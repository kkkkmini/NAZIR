/**
 * Payment Recovery Worker (Step 6, user approval 2026-11-29; DATABASE §11.6 Tx3 / "UNKNOWN 해소", A-031, A-058 ②③,
 * D-003). Resolves attempts whose confirm result is not known:
 *   - CONFIRMING whose 3-minute protection has elapsed (the return request died after Tx1, or before Tx2) → Tx3 first
 *   - UNKNOWN
 *
 * One run:
 *   1. CLAIM ONE row at a time (own short transaction): `FOR UPDATE OF p SKIP LOCKED`, lease = next_requery_at :=
 *      now + LEASE. Claiming one by one (not the whole batch up front) keeps every lease longer than the work done
 *      under it: LEASE (5 min) > worst case per item (lookup 10 s + confirm 60 s + up to three booking transactions of
 *      ≤ 20 s each). Before a confirm is (re)sent the lease is re-checked (fencing): a worker whose lease was taken over
 *      sends nothing. A run stops claiming after RUN_BUDGET so it ends inside the platform's function time limit.
 *      Only payments rows are locked and nothing else is held, so this cannot join a lock cycle with the booking
 *      transactions (quota → orders → payments); a row a booking transaction holds is simply skipped this run.
 *      Parallel workers never pick the same row inside the lease → never two confirms for one payment from workers.
 *      The return request only confirms while the attempt is protected (CONFIRMING < 3 min), the worker only after.
 *   2. per payment, outside any transaction:
 *      a. CONFIRMING → Tx3 (`markConfirmUnknown`)                                 (no provider call)
 *      b. lookup by payment key → APPROVED → Tx2 `applyApproval` (SELL / REVIEW / EXCESS, start-time snapshot)
 *      c. not approved and still inside the confirm resend window (Toss: authentication valid 10 minutes; we stop at
 *         9 minutes after confirm_started_at) → confirm AGAIN with the attempt's FIXED idempotency key (A-058 ②:
 *         the PG answers a repeated key with its first answer, so this cannot charge twice) →
 *         APPROVED → Tx2, DECLINED → failure (PROVIDER_DECLINED, source PG_REQUERY), INDETERMINATE → keep
 *      d. anything else — NOT_FOUND, UNREADABLE, INDETERMINATE, a REPORTED state (incl. ABORTED / EXPIRED), elapsed
 *         time — is NEVER failure evidence here (A-058 ③; the ABORTED/EXPIRED rule waits for Sandbox SBX-06/07):
 *         reschedule (requery_count + 1, next_requery_at by BACKOFF), last_verified_at when the PG answered.
 *      e. unknown longer than PROLONGED_MS → review case PAYMENT_UNKNOWN_PROLONGED (CRITICAL, one open case per
 *         payment) + an [ALERT] log line. The attempt stays UNKNOWN: holds CONFIRMING, seats protected, no resale.
 *   A crash anywhere leaves the lease to expire; the next run picks the row again (every step is idempotent).
 * Never touches PENDING orders, so it cannot race the Step 5 expiry job (that job only expires PENDING orders whose
 * holds are ACTIVE; a confirm-started order keeps CONFIRMING holds).
 */
import { runBookingTx, type BookingTxDeps } from "../booking/tx";
import { openPaymentReviewCase } from "./records";
import type { PaymentProvider, ProviderConfirmResult, ProviderLookupResult } from "./providers/types";
import { applyExpiredConfirm } from "./expiry-evidence";
import { confirmIdempotencyKey } from "./return-flow";
import { applyPaymentFailure } from "./tx-failure";
import { applyApproval, type SalePolicy } from "./tx2-sale";
import { markConfirmUnknown } from "./tx3";

export const RECOVERY_BATCH_DEFAULT = 20;
/** Claim lease: ≥ confirm timeout (60 s) + lookup timeout (10 s) + the transactions, with margin. */
export const RECOVERY_LEASE_MS = 5 * 60_000;
/** Stop claiming new rows after this long (a run must finish inside the function limit; the rest waits a minute). */
export const RECOVERY_RUN_BUDGET_MS = 2 * 60_000;
/**
 * Q-003 recommended schedule (DECISIONS Q-003; A-057 runs the job every minute): first requery right after Tx3 (same
 * run), then +1, +2, +5, +10, +20, +30 minutes, then every 30 minutes. Retry n uses BACKOFF[min(n, last)].
 */
export const RECOVERY_BACKOFF_MS = [60_000, 2 * 60_000, 5 * 60_000, 10 * 60_000, 20 * 60_000, 30 * 60_000] as const;
/** Q-003: warning after 10 minutes unknown (log), review case + CRITICAL alert after 30 minutes (PROLONGED_MS). */
export const UNKNOWN_WARN_MS = 10 * 60_000;
/** Confirm resend only while the PG still holds the authentication (Toss 10 min; 1 min margin). */
export const CONFIRM_RESEND_WINDOW_MS = 9 * 60_000;
/** Alert + review case after this long in UNKNOWN. */
export const PROLONGED_MS = 30 * 60_000;

export function backoffMs(requeryCount: number): number {
  const i = Math.max(0, Math.min(Math.floor(requeryCount), RECOVERY_BACKOFF_MS.length - 1));
  return RECOVERY_BACKOFF_MS[i];
}

export interface RecoveryDeps {
  tx: BookingTxDeps;
  provider: PaymentProvider;
  policy: SalePolicy;
  batchSize?: number;
  runBudgetMs?: number;
}

export type RecoveryItemOutcome =
  | "PAID"
  | "REVIEW" // approval recorded but not sold automatically (REVIEW / EXCESS / incomplete evidence)
  | "FAILED" // explicit decline
  | "ALREADY_RESOLVED" // someone else (return route, another worker) finished it first
  | "NOT_DUE"
  | "PENDING" // still unknown, rescheduled
  | "ERROR"; // unexpected error, rescheduled by the lease

export interface RecoverySummary {
  claimed: number;
  outcomes: Record<RecoveryItemOutcome, number>;
  confirmResent: number;
  /** Same-key confirms sent to obtain the PG's answer for an expired / ended authentication. */
  expiryProbes: number;
  prolonged: number;
}

interface Claimed {
  id: string;
  order_id: string;
  status: string;
  provider_payment_id: string | null;
  requery_count: number;
  confirm_age_ms: unknown;
  unknown_ms: unknown;
  /** The lease written by this claim, in microseconds since the epoch (fencing token; exact, unlike a JS Date). */
  lease: string;
}

/**
 * What to do after the lookup, from the PG's REPORTED state — not from "not approved" alone (A-058 ② / Q-003, provisional
 * until Sandbox SBX-03/06/07):
 *   APPROVED                         → apply (Tx2)
 *   REPORTED READY / AUTH_ONLY       → the PG holds an authenticated, unapproved payment → resend confirm (same key) while
 *                                      inside the window
 *   NOT_FOUND                        → NOT decided (2026-11-30): whether an authenticated-unapproved payment is
 *                                      visible to the lookup, and how a resend behaves after an earlier answer, are
 *                                      Sandbox SBX-06/03 questions → no resend until then (RESEND_ON_NOT_FOUND = false):
 *                                      the attempt stays UNKNOWN, seats protected, prolonged alert after 30 minutes
 *   REPORTED ABORTED / EXPIRED / CANCELED / PARTIAL_CANCELED / WAITING_FOR_DEPOSIT
 *                                    → the PG already ended it → no resend (it cannot succeed); keep UNKNOWN for review
 *   INDETERMINATE / UNREADABLE       → PG state unknown → no resend this round (no blind retries); wait
 * The previous confirm's own answer is not stored: the PG returns the FIRST answer for a repeated key (15 days), so the
 * resend itself yields the previous request's result (DECLINED → failure evidence, APPROVED → Tx2).
 */
export type RecoveryAction = "APPLY" | "RESEND_CONFIRM" | "PROBE_EXPIRY" | "WAIT";
/**
 * Expiry probe (user decision 2026-12-01, Sandbox SBX-07): an authentication older than Toss's 10 minutes stays
 * IN_PROGRESS in lookups until a confirm is sent; the same-key confirm then answers EXPIRED_PAYMENT and the payment
 * becomes ABORTED. So past this age (confirm_started_at + 11 min ≥ authentication + 10 min) one same-key confirm is sent
 * to obtain the PG's answer — APPROVED (it was approved after all) → Tx2, DECLINED → failure, `expired` + a matching
 * ABORTED/EXPIRED lookup → failure (expiry-evidence.ts). The same probe is used when the lookup already reports ABORTED /
 * EXPIRED: the fixed key replays the FIRST answer for this attempt, so the evidence pairs with that answer.
 */
export const EXPIRY_PROBE_AFTER_MS = 11 * 60_000;
/** Provisional switch, flipped only after SBX-06/03 show resending on NOT_FOUND is safe (user decision 2026-11-30). */
export const RESEND_ON_NOT_FOUND = false;
export function planRecoveryAction(lookup: ProviderLookupResult, confirmAgeMs: number): RecoveryAction {
  if (lookup.kind === "APPROVED") return "APPLY";
  const age = Number.isFinite(confirmAgeMs) && confirmAgeMs >= 0 ? confirmAgeMs : null;
  if (age === null) return "WAIT";
  if (lookup.kind === "NOT_FOUND") return RESEND_ON_NOT_FOUND && age < CONFIRM_RESEND_WINDOW_MS ? "RESEND_CONFIRM" : "WAIT";
  if (lookup.kind !== "REPORTED") return "WAIT"; // lookup failed / unreadable: PG state unknown — no blind confirm
  if (lookup.state === "READY" || lookup.state === "AUTH_ONLY") {
    if (age < CONFIRM_RESEND_WINDOW_MS) return "RESEND_CONFIRM";
    return age >= EXPIRY_PROBE_AFTER_MS ? "PROBE_EXPIRY" : "WAIT";
  }
  if (lookup.state === "ABORTED" || lookup.state === "EXPIRED") return "PROBE_EXPIRY";
  return "WAIT"; // CANCELED / PARTIAL_CANCELED / WAITING_FOR_DEPOSIT: review, never a confirm
}

async function stillLeased(deps: RecoveryDeps, c: Claimed): Promise<boolean> {
  const r = await runBookingTx(deps.tx, {
    name: "payment.recovery.fence",
    fn: (tx) => tx<{ ok: boolean }>(`SELECT (extract(epoch FROM "next_requery_at") * 1000000)::bigint = $2::bigint AS "ok" FROM "payments" WHERE "id" = $1::uuid AND "status" IN ('CONFIRMING','UNKNOWN')`, [c.id, c.lease]),
  });
  return r[0]?.ok === true;
}

async function claim(deps: RecoveryDeps, limit: number): Promise<Claimed[]> {
  return runBookingTx(deps.tx, {
    name: "payment.recovery.claim",
    fn: (tx) =>
      tx<Claimed>(
        `WITH due AS (
           SELECT p."id" FROM "payments" p JOIN "orders" o ON o."id" = p."order_id"
            WHERE p."provider" = $1
              AND ((p."status" = 'CONFIRMING' AND o."confirm_protected_until" <= clock_timestamp()) OR p."status" = 'UNKNOWN')
              AND (p."next_requery_at" IS NULL OR p."next_requery_at" <= clock_timestamp())
            ORDER BY COALESCE(p."next_requery_at", p."confirm_started_at"), p."id"
            LIMIT $2
            FOR UPDATE OF p SKIP LOCKED)
         UPDATE "payments" p SET "next_requery_at" = clock_timestamp() + $3::int * interval '1 millisecond', "updated_at" = now()
           FROM due WHERE p."id" = due."id"
         RETURNING p."id", p."order_id", (extract(epoch FROM p."next_requery_at") * 1000000)::bigint::text AS "lease", p."status", p."provider_payment_id", p."requery_count",
                   floor(extract(epoch FROM (clock_timestamp() - p."confirm_started_at")) * 1000)::bigint AS "confirm_age_ms",
                   floor(extract(epoch FROM (clock_timestamp() - COALESCE(p."unknown_since", p."confirm_started_at"))) * 1000)::bigint AS "unknown_ms"`,
        [deps.provider.name, limit, RECOVERY_LEASE_MS],
      ),
  });
}

async function reschedule(deps: RecoveryDeps, id: string, verified: boolean): Promise<void> {
  await runBookingTx(deps.tx, {
    name: "payment.recovery.reschedule",
    fn: async (tx) => {
      const [r] = await tx<{ requery_count: number }>(`SELECT "requery_count" FROM "payments" WHERE "id" = $1::uuid`, [id]);
      if (!r) return;
      await tx(
        `UPDATE "payments" SET "requery_count" = "requery_count" + 1, "next_requery_at" = clock_timestamp() + $2::int * interval '1 millisecond',
                "last_verified_at" = CASE WHEN $3::boolean THEN clock_timestamp() ELSE "last_verified_at" END, "updated_at" = now()
          WHERE "id" = $1::uuid AND "status" IN ('CONFIRMING', 'UNKNOWN')`,
        [id, backoffMs(r.requery_count), verified],
      );
    },
  });
}

async function flagProlonged(deps: RecoveryDeps, c: Claimed): Promise<boolean> {
  const ref = await runBookingTx(deps.tx, {
    name: "payment.recovery.prolonged",
    fn: (tx) =>
      openPaymentReviewCase(tx, {
        type: "PAYMENT_UNKNOWN_PROLONGED",
        orderId: c.order_id,
        paymentId: c.id,
        detail: { unknownMinutes: Math.floor(Number(c.unknown_ms) / 60_000), requeryCount: c.requery_count },
      }),
  });
  if (ref.created) console.error(`[ALERT][payment-recovery] payment unresolved > ${PROLONGED_MS / 60_000} min payment=${c.id} order=${c.order_id}`);
  return ref.created;
}

function answered(r: ProviderLookupResult): boolean {
  return r.kind === "APPROVED" || r.kind === "REPORTED" || r.kind === "NOT_FOUND";
}

async function approve(deps: RecoveryDeps, r: Extract<ProviderConfirmResult | ProviderLookupResult, { kind: "APPROVED" }>): Promise<RecoveryItemOutcome | null> {
  const s = await applyApproval(deps.tx, { provider: deps.provider.name, approved: r.payment, source: "PG_REQUERY" }, deps.policy);
  if (s.kind === "sold") return "PAID";
  if (s.kind === "already_applied") return "ALREADY_RESOLVED";
  if (s.kind === "refused") {
    console.error(`[ALERT][payment-recovery] approval found but not applied payment=${s.paymentId ?? "?"} reason=${s.reason}`);
    return null; // stays unknown, rescheduled, prolonged alert follows
  }
  return "REVIEW";
}

async function recoverOne(deps: RecoveryDeps, c: Claimed, summary: RecoverySummary): Promise<RecoveryItemOutcome> {
  if (c.status === "CONFIRMING") {
    const t3 = await markConfirmUnknown(deps.tx, c.order_id);
    if (t3.kind === "not_due") return "NOT_DUE";
    if (t3.kind === "not_confirming" && !t3.paymentStatuses.includes("UNKNOWN")) return "ALREADY_RESOLVED";
    if (t3.kind === "inconsistent" || t3.kind === "not_found") return "ERROR";
  }
  if (!c.provider_payment_id) {
    console.error(`[ALERT][payment-recovery] confirm-started payment without a payment key payment=${c.id}`);
    return "ERROR";
  }

  const lookup = await deps.provider.getPaymentByKey({ providerPaymentId: c.provider_payment_id });
  const action = planRecoveryAction(lookup, Number(c.confirm_age_ms));
  if (action === "APPLY" && lookup.kind === "APPROVED") {
    const o = await approve(deps, lookup);
    if (o) return o;
  } else if (action === "RESEND_CONFIRM" || action === "PROBE_EXPIRY") {
    if (!(await stillLeased(deps, c))) return "ERROR"; // lease taken over: never send a confirm without it
    const [p] = await runBookingTx(deps.tx, {
      name: "payment.recovery.read",
      fn: (tx) => tx<{ merchant_payment_ref: string; requested_amount: string; status: string }>(`SELECT "merchant_payment_ref", "requested_amount"::text, "status" FROM "payments" WHERE "id" = $1::uuid`, [c.id]),
    });
    if (!p || (p.status !== "UNKNOWN" && p.status !== "CONFIRMING")) return "ALREADY_RESOLVED";
    if (action === "RESEND_CONFIRM") summary.confirmResent++;
    else summary.expiryProbes++;
    const r = await deps.provider.confirm({
      providerPaymentId: c.provider_payment_id,
      merchantPaymentRef: p.merchant_payment_ref,
      amount: BigInt(p.requested_amount),
      idempotencyKey: confirmIdempotencyKey(c.id),
    });
    if (r.kind === "APPROVED") {
      const o = await approve(deps, r);
      if (o) return o;
    } else if (r.kind === "DECLINED") {
      const f = await applyPaymentFailure(deps.tx, { paymentId: c.id, evidence: { kind: "PROVIDER_DECLINED", code: r.code }, source: "PG_REQUERY" });
      if (f.kind === "failed") return "FAILED";
      if (f.kind === "refused" && f.reason === "NOT_CONFIRM_STARTED") return "ALREADY_RESOLVED";
    } else if (r.reason === "expired") {
      const f = await applyExpiredConfirm(
        { tx: deps.tx, provider: deps.provider, expectedMerchantIds: deps.policy.expectedMerchantIds },
        c.id,
        { providerPaymentId: c.provider_payment_id, merchantPaymentRef: p.merchant_payment_ref, amount: BigInt(p.requested_amount) },
        "PG_REQUERY",
      );
      if (f?.kind === "failed") return "FAILED";
      if (f?.kind === "refused" && f.reason === "NOT_CONFIRM_STARTED") return "ALREADY_RESOLVED";
    }
  }

  if (lookup.kind === "REPORTED" && action === "WAIT")
    console.warn(`[payment-recovery] PG reports ${lookup.state} for an unresolved payment=${c.id} (not failure evidence: A-058 ③)`);
  await reschedule(deps, c.id, answered(lookup));
  const unknownMs = Number(c.unknown_ms);
  if (unknownMs >= PROLONGED_MS) {
    if (await flagProlonged(deps, c)) summary.prolonged++;
  } else if (unknownMs >= UNKNOWN_WARN_MS) console.warn(`[payment-recovery] payment unresolved > ${UNKNOWN_WARN_MS / 60_000} min payment=${c.id}`);
  return "PENDING";
}

/** One recovery run. Safe to run concurrently and repeatedly (lease + idempotent steps). */
export async function runRecoveryBatch(deps: RecoveryDeps): Promise<RecoverySummary> {
  const summary: RecoverySummary = {
    claimed: 0,
    outcomes: { PAID: 0, REVIEW: 0, FAILED: 0, ALREADY_RESOLVED: 0, NOT_DUE: 0, PENDING: 0, ERROR: 0 },
    confirmResent: 0,
    expiryProbes: 0,
    prolonged: 0,
  };
  const started = Date.now();
  const max = deps.batchSize ?? RECOVERY_BATCH_DEFAULT;
  while (summary.claimed < max && Date.now() - started < (deps.runBudgetMs ?? RECOVERY_RUN_BUDGET_MS)) {
    const [c] = await claim(deps, 1);
    if (!c) break;
    summary.claimed++;
    let o: RecoveryItemOutcome;
    try {
      o = await recoverOne(deps, c, summary);
    } catch (e) {
      console.error(`[payment-recovery] item failed payment=${c.id}:`, e instanceof Error ? e.name : typeof e);
      o = "ERROR"; // the lease expires; the next run retries
    }
    summary.outcomes[o]++;
  }
  if (summary.outcomes.ERROR > 0) console.error(`[ALERT][payment-recovery] ${summary.outcomes.ERROR} item(s) failed this run`);
  return summary;
}
