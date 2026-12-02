/**
 * UNKNOWN recovery worker (Step 6 unit 6; DATABASE §11.6 "Tx3 — 재조회 작업이 수행" / "UNKNOWN 해소", ARCHITECTURE
 * §5.3, A-003, A-031, D-003). One run:
 *
 *   A. Tx3 sweep — orders PAYMENT_CONFIRMING whose 3-minute protection is over → markConfirmUnknown (existing Tx3,
 *      idempotent, one transaction per order; holds stay CONFIRMING).
 *   B. claim — ONE short transaction: UNKNOWN payments of this provider with next_requery_at NULL or due, oldest first,
 *      `FOR UPDATE SKIP LOCKED`; each gets next_requery_at = now + lease and requery_count + 1, then COMMIT. The new
 *      next_requery_at is the claim token. A crashed / slow worker's claim simply expires (lease), no cleanup needed.
 *      Concurrent workers never claim the same payment (SKIP LOCKED + the updated due time).
 *   C. per claimed payment, OUTSIDE any transaction: provider.getPaymentByKey(payment key stored by Tx1), then
 *        APPROVED                    → applyApproval(source PG_REQUERY)   (normal sale / review / EXCESS, unchanged)
 *        Mock reports ABORTED / EXPIRED → settleProvenFailure(PROVIDER_REPORTED)  (planFailure decides; holds expire only
 *                                      through Step 5 expireOrder when the deadline is over)
 *        anything else (AUTH_ONLY, READY, CANCELED…, NOT_FOUND, UNREADABLE, INDETERMINATE, a refusal of the above,
 *        or an exception)            → nothing about the payment changes; it is rescheduled by Q-003's schedule,
 *                                      but only if our claim token still stands (fencing).
 *      No confirm is re-sent from here: A-031 limits the same-key confirm retry to the 3-minute protection.
 *
 * Lock note: B locks only payments rows, with SKIP LOCKED (never waits) and holds them for one UPDATE, so it cannot
 * take part in a deadlock with the quota → order → payments order of Tx1/Tx2/Tx3. C uses the existing transactions
 * (each in the global lock order). Nothing here ever fails a payment, releases a seat or allows a new payment because
 * of time, attempt count, NOT_FOUND or silence.
 */
import type { BookingTxDeps } from "../booking/tx";
import { runBookingTx } from "../booking/tx";
import type { SqlExecutor } from "../db/sql";
import type { PaymentProvider, ProviderLookupResult } from "./providers/types";
import { requeryElapsedSec, type RecoveryConfig } from "./recovery-config";
import type { ApprovalPolicy } from "./state-machine";
import { settleProvenFailure } from "./tx2-failure";
import { applyApproval } from "./tx2-sale";
import { markConfirmUnknown } from "./tx3";
import {inspectUnknownEscalations,type UnknownEscalationSummary} from "./unknown-escalation";

export interface RecoveryDeps {
  tx: BookingTxDeps;
  /** null: this environment cannot query the PG (e.g. Mock outside tests) — only the Tx3 sweep runs. */
  provider: PaymentProvider | null;
  policy: ApprovalPolicy;
  config: RecoveryConfig;
}

export type RequeryResultKind = "approved" | "failed" | "rescheduled" | "lost_claim" | "error";

export interface RecoverySummary {
  tx3: { scanned: number; unknown: number; other: number; errors: number };
  claimed: number;
  results: Record<RequeryResultKind, number>;
  /** Fixed reason tokens of the rescheduled / refused ones (no PG text, no ids). */
  reasons: Record<string, number>;
  /** Diagnostics: UNKNOWN payments of this provider older than prolongedAfterSec (none of them is changed for it). */
  prolonged: number;
  providerAvailable: boolean;
  escalation: UnknownEscalationSummary;
}

interface Claimed {
  id: string;
  merchant_payment_ref: string;
  provider_payment_id: string | null;
  requery_count: number;
  token: string;
}

async function sweepTx3(deps: RecoveryDeps, s: RecoverySummary): Promise<void> {
  const due = await runBookingTx(deps.tx, {
    name: "payment.recovery.tx3-scan",
    fn: (tx: SqlExecutor) =>
      tx<{ id: string }>(
        `SELECT "id" FROM "orders" WHERE "status" = 'PAYMENT_CONFIRMING' AND "confirm_protected_until" <= clock_timestamp()
          ORDER BY "confirm_protected_until", "id" LIMIT $1`,
        [deps.config.batchSize],
      ),
  });
  for (const o of due) {
    s.tx3.scanned++;
    try {
      const r = await markConfirmUnknown(deps.tx, o.id);
      if (r.kind === "unknown") s.tx3.unknown++;
      else s.tx3.other++;
    } catch (e) {
      s.tx3.other++;
      s.tx3.errors++;
      console.error("[payment-recovery] tx3 failed:", e instanceof Error ? e.name : typeof e);
    }
  }
}

async function claim(deps: RecoveryDeps, provider: PaymentProvider, paymentId: string | null = null): Promise<Claimed[]> {
  return runBookingTx(deps.tx, {
    name: "payment.recovery.claim",
    fn: (tx: SqlExecutor) =>
      tx<Claimed>(
        `WITH c AS (
           SELECT "id" FROM "payments"
            WHERE "status" = 'UNKNOWN' AND "provider" = $1 AND ($4::uuid IS NULL OR "id" = $4::uuid) AND ("next_requery_at" IS NULL OR "next_requery_at" <= clock_timestamp())
            ORDER BY "next_requery_at" NULLS FIRST, "id" LIMIT $2 FOR UPDATE SKIP LOCKED)
         UPDATE "payments" p SET "next_requery_at" = clock_timestamp() + $3::int * interval '1 second', "requery_count" = p."requery_count" + 1, "updated_at" = now()
           FROM c WHERE p."id" = c."id"
         RETURNING p."id", p."merchant_payment_ref", p."provider_payment_id", p."requery_count" - 1 AS "requery_count", p."next_requery_at"::text AS "token"`,
        [provider.name, paymentId === null ? deps.config.batchSize : 1, deps.config.leaseSec, paymentId],
      ),
  });
}

/** Reschedule a claimed payment that is still UNKNOWN — only while our claim token stands (a newer claim wins). */
async function reschedule(deps: RecoveryDeps, c: Claimed): Promise<boolean> {
  const nextIndex=c.requery_count+1;
  const offset=requeryElapsedSec(deps.config,nextIndex);
  // During the finite schedule, a missed slot is immediately due. Once the last
  // interval repeats, skip missed steady-state slots rather than replaying a backlog.
  const repeat=nextIndex>=deps.config.scheduleSec.length-1?deps.config.scheduleSec.at(-1)??0:0;
  const r = await runBookingTx(deps.tx, {
    name: "payment.recovery.reschedule",
    fn: (tx: SqlExecutor) =>
      tx<{ id: string }>(
        `UPDATE "payments" SET "next_requery_at" = GREATEST(clock_timestamp(), COALESCE("unknown_since",clock_timestamp()) +
          CASE WHEN $4::bigint > 0 THEN GREATEST($3::bigint, $3::bigint + $4::bigint * GREATEST(0, floor((extract(epoch FROM (clock_timestamp() - COALESCE("unknown_since",clock_timestamp()))) - $3::bigint) / NULLIF($4::bigint,0)) + 1))
          ELSE $3::bigint END * interval '1 second'), "last_verified_at" = clock_timestamp(), "updated_at" = now()
          WHERE "id" = $1::uuid AND "status" = 'UNKNOWN' AND "next_requery_at" = $2::timestamptz AND "requery_count" = $5::int + 1 RETURNING "id"`,
        [c.id, c.token, offset, repeat, c.requery_count],
      ),
  });
  return r.length === 1;
}

function lookupReason(r: ProviderLookupResult): string {
  if (r.kind === "REPORTED") return `reported_${r.state.toLowerCase()}`;
  if (r.kind === "INDETERMINATE") return `indeterminate_${r.reason}`;
  return r.kind.toLowerCase();
}

async function requeryOne(deps: RecoveryDeps, provider: PaymentProvider, c: Claimed, s: RecoverySummary): Promise<void> {
  const count = (reason: string) => (s.reasons[reason] = (s.reasons[reason] ?? 0) + 1);
  const later = async (reason: string) => {
    count(reason);
    s.results[(await reschedule(deps, c)) ? "rescheduled" : "lost_claim"]++;
  };
  // Large batches may wait behind earlier provider calls. Skip expired/superseded claims before I/O.
  const [active] = await runBookingTx(deps.tx, {name:"payment.recovery.lease-check",fn:tx=>tx<{active:boolean}>("SELECT EXISTS(SELECT 1 FROM payments WHERE id=$1::uuid AND status='UNKNOWN' AND next_requery_at=$2::timestamptz AND next_requery_at>clock_timestamp() AND requery_count=$3::int+1) AS active",[c.id,c.token,c.requery_count])});
  if(!active?.active){count("lease_not_current");s.results.lost_claim++;return;}
  if (!c.provider_payment_id) return later("no_payment_key"); // impossible after Tx1; never guessed
  let r: ProviderLookupResult;
  try {
    r = await provider.getPaymentByKey({ providerPaymentId: c.provider_payment_id });
  } catch (e) {
    console.error("[payment-recovery] lookup failed:", e instanceof Error ? e.name : typeof e);
    return later("lookup_exception");
  }
  if (r.kind === "APPROVED") {
    if (r.payment.providerPaymentId !== c.provider_payment_id || r.payment.merchantPaymentRef !== c.merchant_payment_ref)
      return later("approval_binding_mismatch");
    const a = await applyApproval(deps.tx, { provider: provider.name, approved: r.payment, source: "PG_REQUERY" }, deps.policy);
    if (a.kind === "refused") {
      console.error(`[payment-recovery] approval not applied: ${a.reason} payment=${c.id}`);
      return later(`approval_refused_${a.reason.toLowerCase()}`);
    }
    s.results.approved++;
    return;
  }
  // Toss lookup alone cannot establish the confirm-expiry sequence.
  if (provider.name === "MOCK" && r.kind === "REPORTED" && (r.state === "ABORTED" || r.state === "EXPIRED")) {
    if (r.providerPaymentId !== c.provider_payment_id || r.merchantPaymentRef !== c.merchant_payment_ref)
      return later("failure_binding_mismatch");
    const f = await settleProvenFailure(deps.tx, {
      provider: provider.name,
      merchantPaymentRef: c.merchant_payment_ref,
      providerPaymentId: c.provider_payment_id,
      evidence: { kind: "PROVIDER_REPORTED", state: r.state },
      source: "PG_REQUERY", recoveryClaim:{token:c.token,previousCount:c.requery_count},
    });
    if (f.kind === "refused") {
      if(f.reason==="STALE_RECOVERY_CLAIM"){count("stale_negative_claim");s.results.lost_claim++;return;}
      console.error(`[payment-recovery] failure not applied: ${f.reason} payment=${c.id}`);
      return later(`failure_refused_${f.reason.toLowerCase()}`);
    }
    s.results.failed++;
    return;
  }
  return later(lookupReason(r));
}

function emptySummary(deps:RecoveryDeps):RecoverySummary {
  return {
    tx3: { scanned: 0, unknown: 0, other: 0, errors: 0 },
    claimed: 0,
    results: { approved: 0, failed: 0, rescheduled: 0, lost_claim: 0, error: 0 },
    reasons: {},
    prolonged: 0,
    providerAvailable: deps.provider !== null,
    escalation:{alertDue:0,imminent:0,reviewCreated:0,reviewErrors:0,alertsCreated:0},
  };
}

/** Same due-time and lease as scheduled recovery. No broad sweep or confirm resend. */
export async function runTargetedPaymentRecovery(deps:RecoveryDeps,paymentId:string):Promise<{kind:"PROVIDER_UNAVAILABLE"|"NOT_DUE_OR_INELIGIBLE"|"CHECKED";results:RecoverySummary["results"];reasons:RecoverySummary["reasons"]}>{
  if(!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(paymentId))throw new Error("INVALID_PAYMENT_ID");
  const s=emptySummary(deps),provider=deps.provider;
  if(!provider)return {kind:"PROVIDER_UNAVAILABLE",results:s.results,reasons:s.reasons};
  const [c]=await claim(deps,provider,paymentId);
  if(!c)return {kind:"NOT_DUE_OR_INELIGIBLE",results:s.results,reasons:s.reasons};
  try{await requeryOne(deps,provider,c,s);}catch{ s.results.error++; }
  return {kind:"CHECKED",results:s.results,reasons:s.reasons};
}

export async function runPaymentRecovery(deps: RecoveryDeps): Promise<RecoverySummary> {
  const s=emptySummary(deps);
  await sweepTx3(deps, s);
  const provider = deps.provider;
  if (provider) {
    const claimed = await claim(deps, provider);
    s.claimed = claimed.length;
    for (const c of claimed) {
      try {
        await requeryOne(deps, provider, c, s);
      } catch (e) {
        // e.g. the DB failed while recording an approval: nothing partial was written; the lease expires and a later
        // run looks the payment up again.
        s.results.error++;
        console.error("[payment-recovery] requery failed:", e instanceof Error ? e.name : typeof e);
      }
    }
  }
  const [p] = await runBookingTx(deps.tx, {
    name: "payment.recovery.diagnostics",
    fn: (tx: SqlExecutor) =>
      tx<{ n: number }>(
        `SELECT count(*)::int AS "n" FROM "payments" WHERE "status" = 'UNKNOWN' AND "unknown_since" <= clock_timestamp() - $1::int * interval '1 second'`,
        [deps.config.prolongedAfterSec],
      ),
  });
  s.prolonged = Number(p.n);
  s.escalation=await inspectUnknownEscalations(deps.tx,deps.config.batchSize);
  return s;
}
