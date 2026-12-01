/**
 * PG return processing — success / fail return of the payment window (Step 6 1차-B, API_SPEC §4.7, DATABASE §11.6,
 * D-003, A-001~A-003, A-055, A-058). Domain part; the HTTP layer is ./return-route.ts.
 *
 * Success return (`paymentKey`, `orderId` = merchant reference, `amount`):
 *   0. binding check (A-058): when the browser sent a binding cookie, it must be the binding of the order's identity
 *      session. A mismatch changes nothing and calls nothing. No cookie (mobile app switch, other browser tab policy)
 *      → continue: the 192-bit merchant reference + the single-use READY state are the first-line check.
 *   1. Tx1 `enterConfirm` (READY → CONFIRMING, 3-minute protection, committed BEFORE any external call)
 *   2. provider.confirm with the server amount and the attempt's FIXED idempotency key (A-058 ②), outside any tx
 *   3. APPROVED      → `applyApproval` (Tx2: SELL / REVIEW / EXCESS, A-030 snapshot)
 *      DECLINED      → `applyPaymentFailure` (PROVIDER_DECLINED, source RETURN)
 *      INDETERMINATE → nothing: the attempt stays CONFIRMING; Tx3 / recovery resolve it later (A-058 ③). No second
 *                      confirm inside the request: the retry conditions are not decided (Q-003, Sandbox SBX).
 *   A thrown error after Tx1 (provider bug, DB failure in Tx2) is logged and also leaves the attempt CONFIRMING —
 *   never a failure, never a sale.
 *
 * Fail return (`code`, `message`, `orderId`): the fail URL carries nothing the PG signs, so it is NOT proof that the
 * buyer gave up. It changes state ONLY when the browser presents the order's binding cookie (same browser): then a
 * READY attempt → CANCELED (nothing was charged: confirm was never called). Without the cookie (mobile app switch, or a
 * forged request) nothing is written: the READY attempt stays usable and is replaced by the next payment start or ends
 * with the hold (Step 5). The order stays PENDING with its holds either way. The provider message is never stored; the
 * code is stored only as a fixed-format token in the status log note.
 *
 * Browser return parameters are never evidence of a payment result (§4.7): only the server's confirm answer is.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { runBookingTx, type BookingTxDeps } from "../booking/tx";
import type { SqlExecutor } from "../db/sql";
import type { PaymentProvider, PaymentProviderName } from "./providers/types";
import { MERCHANT_PAYMENT_REF } from "./providers/types";
import { applyExpiredConfirm, preConfirmCheck } from "./expiry-evidence";
import { enterConfirm, type Tx1Outcome } from "./tx1";
import { applyPaymentFailure } from "./tx-failure";
import { applyApproval, type SalePolicy } from "./tx2-sale";
import { lockOrderForPayment, lockOrderPayments } from "./tx-common";

export interface ReturnFlowDeps {
  tx: BookingTxDeps;
  provider: PaymentProvider;
  policy: SalePolicy;
  /**
   * PAYMENT_RETURN_NONCE_REQUIRED. false (default) until Sandbox SBX-10 shows the PG keeps the extra `rn` query on the
   * redirect: then a present nonce must match, an absent one is tolerated. true: a success return without a matching
   * nonce is refused (nothing written, no confirm).
   */
  nonceRequired?: boolean;
}

/** Name of the return nonce query parameter the server puts into successUrl / failUrl (start-payment.ts). */
export const RETURN_NONCE_PARAM = "rn";
const NONCE = /^[A-Za-z0-9_-]{43}$/;

export function returnNonceHash(nonce: string): string {
  return createHash("sha256").update(nonce, "utf8").digest("hex");
}

/** A-058 ②: ONE fixed confirm idempotency key per payment attempt (derived, so every retry / recovery sends the same). */
export function confirmIdempotencyKey(paymentId: string): string {
  return `nazir-confirm-${paymentId}`;
}

export type ReturnResult =
  /** Where the browser goes next: the order's result page, or (no order known / refused) the generic notice. */
  | { kind: "order"; orderId: string; paymentId: string; outcome: ReturnOutcome }
  | { kind: "invalid"; reason: "INVALID_INPUT" | "PAYMENT_NOT_FOUND" | "PROVIDER_MISMATCH" | "BINDING_MISMATCH" | "NONCE_MISMATCH" | "NONCE_MISSING" | "PG_KEY_NOT_FOUND" | "PG_BINDING_MISMATCH" };

export type ReturnOutcome =
  | "PAID" //          Tx2 sold
  | "REVIEW" //        Tx2 recorded an approval it could not sell automatically (REVIEW / EXCESS / incomplete evidence)
  | "FAILED" //        explicit decline applied
  | "CONFIRMING" //    result not known yet (indeterminate, error, or Tx2 refused) — status API / recovery continue
  | "NOT_STARTED" //   Tx1 refused (NO_CHANGE: amount mismatch, replay, replaced attempt, …) or fail return
  | "EXPIRED"; //      hold expired at return

export interface SuccessReturnInput {
  provider: PaymentProviderName;
  merchantPaymentRef: string;
  providerPaymentId: string;
  /** Raw `amount` query value; parsed here, compared by Tx1 (A-055). */
  amountRaw: string;
  /** sha256 of the binding cookie when the browser sent one, else null. */
  bindingHash: string | null;
  /** The `rn` query value when present (repeated / absent → null). */
  nonce: string | null;
}

export interface FailReturnInput {
  provider: PaymentProviderName;
  merchantPaymentRef: string;
  code: string | null;
  bindingHash: string | null;
  nonce: string | null;
}

const AMOUNT = /^[1-9][0-9]{0,15}$/;
const CODE_TOKEN = /^[A-Z0-9_]{1,64}$/;

interface AttemptRef {
  paymentId: string;
  orderId: string;
  provider: string;
  bindingHash: string;
  nonceHash: string;
}

/** Immutable facts of the attempt (no lock): its order and the binding of the order's identity session. */
async function findAttempt(tx: SqlExecutor, merchantPaymentRef: string): Promise<AttemptRef | null> {
  const rows = await tx<{ payment_id: string; order_id: string; provider: string; browser_binding_hash: string; return_nonce_hash: string }>(
    `SELECT p."id" AS "payment_id", p."order_id", p."provider", s."browser_binding_hash", p."return_nonce_hash"
       FROM "payments" p JOIN "orders" o ON o."id" = p."order_id" JOIN "identity_sessions" s ON s."id" = o."identity_session_id"
      WHERE p."merchant_payment_ref" = $1`,
    [merchantPaymentRef],
  );
  const r = rows[0];
  return r ? { paymentId: r.payment_id, orderId: r.order_id, provider: r.provider, bindingHash: r.browser_binding_hash, nonceHash: r.return_nonce_hash } : null;
}

async function resolveAttempt(
  deps: { tx: BookingTxDeps },
  provider: PaymentProviderName,
  merchantPaymentRef: string,
  bindingHash: string | null,
  nonce: string | null,
): Promise<AttemptRef | Extract<ReturnResult, { kind: "invalid" }>> {
  if (nonce !== null && !NONCE.test(nonce)) return { kind: "invalid", reason: "NONCE_MISMATCH" };
  if (typeof merchantPaymentRef !== "string" || !MERCHANT_PAYMENT_REF.test(merchantPaymentRef)) return { kind: "invalid", reason: "INVALID_INPUT" };
  const a = await runBookingTx(deps.tx, { name: "payment.return.find", fn: (tx) => findAttempt(tx, merchantPaymentRef) });
  if (!a) return { kind: "invalid", reason: "PAYMENT_NOT_FOUND" };
  if (a.provider !== provider) return { kind: "invalid", reason: "PROVIDER_MISMATCH" };
  if (bindingHash !== null && bindingHash !== a.bindingHash) return { kind: "invalid", reason: "BINDING_MISMATCH" };
  if (nonce !== null && !nonceMatches(nonce, a.nonceHash)) return { kind: "invalid", reason: "NONCE_MISMATCH" };
  return a;
}

function nonceMatches(nonce: string, storedHash: string): boolean {
  const a = Buffer.from(returnNonceHash(nonce), "hex");
  const b = Buffer.from(storedHash, "hex");
  return a.length === 32 && b.length === 32 && timingSafeEqual(a, b);
}

function tx1Outcome(o: Extract<Tx1Outcome, { kind: "refused" }>): ReturnOutcome {
  if (o.disposition.kind === "EXPIRE_ORDER") return "EXPIRED";
  // A replayed return of an attempt that is already being confirmed / was confirmed: show the current state.
  if (o.paymentStatus === "CONFIRMING" || o.paymentStatus === "UNKNOWN") return "CONFIRMING";
  if (o.paymentStatus === "SUCCEEDED") return o.orderStatus === "PAID" ? "PAID" : "REVIEW";
  return "NOT_STARTED";
}

export async function processSuccessReturn(deps: ReturnFlowDeps, input: SuccessReturnInput): Promise<ReturnResult> {
  if (typeof input.amountRaw !== "string" || !AMOUNT.test(input.amountRaw)) return { kind: "invalid", reason: "INVALID_INPUT" };
  if (deps.nonceRequired && input.nonce === null) return { kind: "invalid", reason: "NONCE_MISSING" };
  const a = await resolveAttempt(deps, input.provider, input.merchantPaymentRef, input.bindingHash, input.nonce);
  if ("kind" in a) return a;
  const at = { kind: "order" as const, orderId: a.orderId, paymentId: a.paymentId };

  // Pre-confirm binding check (2026-12-01): the PG's own facts for this payment key, before anything is written.
  let lookup;
  try {
    lookup = await deps.provider.getPaymentByKey({ providerPaymentId: input.providerPaymentId });
  } catch (e) {
    lookup = { kind: "INDETERMINATE" as const, reason: "transport_error" as const };
    console.warn("[payment-return] pre-confirm lookup threw:", e instanceof Error ? e.name : typeof e);
  }
  const verdict = preConfirmCheck(lookup, { providerPaymentId: input.providerPaymentId, merchantPaymentRef: input.merchantPaymentRef, amount: BigInt(input.amountRaw) }, deps.policy.expectedMerchantIds);
  if (verdict.kind === "REFUSE") {
    console.warn(`[payment-return] pre-confirm check refused payment=${a.paymentId} reason=${verdict.reason}`);
    if (verdict.reason === "NOT_FOUND") return { kind: "invalid", reason: "PG_KEY_NOT_FOUND" };
    if (verdict.reason === "MISMATCH") return { kind: "invalid", reason: "PG_BINDING_MISMATCH" };
    return { ...at, outcome: "NOT_STARTED" }; // the PG already ended this authentication: nothing to confirm
  }
  if (verdict.kind === "PROCEED_UNVERIFIED") console.warn(`[payment-return] pre-confirm lookup unavailable (${verdict.reason}) payment=${a.paymentId}: continuing on nonce + reference`);

  const t1 = await enterConfirm(deps.tx, {
    provider: input.provider,
    merchantPaymentRef: input.merchantPaymentRef,
    providerPaymentId: input.providerPaymentId,
    amount: BigInt(input.amountRaw),
  });
  if (t1.kind === "refused") {
    if (t1.reason === "INVALID_INPUT") return { kind: "invalid", reason: "INVALID_INPUT" };
    return { ...at, outcome: tx1Outcome(t1) };
  }

  // Tx1 committed: from here every unexpected error leaves the attempt CONFIRMING (protected), never failed or sold.
  try {
    const r = await deps.provider.confirm({
      providerPaymentId: t1.providerPaymentId,
      merchantPaymentRef: t1.merchantPaymentRef,
      amount: t1.amount,
      idempotencyKey: confirmIdempotencyKey(t1.paymentId),
    });
    if (r.kind === "INDETERMINATE") {
      console.warn(`[payment-return] confirm indeterminate payment=${t1.paymentId} reason=${r.reason}`);
      if (r.reason === "expired") {
        const f = await applyExpiredConfirm(
          { tx: deps.tx, provider: deps.provider, expectedMerchantIds: deps.policy.expectedMerchantIds },
          t1.paymentId,
          { providerPaymentId: t1.providerPaymentId, merchantPaymentRef: t1.merchantPaymentRef, amount: t1.amount },
          "RETURN",
        );
        if (f?.kind === "failed") return { ...at, outcome: f.orderStatus === "EXPIRED" ? "EXPIRED" : "FAILED" };
      }
      return { ...at, outcome: "CONFIRMING" };
    }
    if (r.kind === "DECLINED") {
      const f = await applyPaymentFailure(deps.tx, { paymentId: t1.paymentId, evidence: { kind: "PROVIDER_DECLINED", code: r.code }, source: "RETURN" });
      if (f.kind === "failed") return { ...at, outcome: f.orderStatus === "EXPIRED" ? "EXPIRED" : "FAILED" };
      console.error(`[payment-return] decline not applied payment=${t1.paymentId} outcome=${f.kind}`);
      return { ...at, outcome: "CONFIRMING" };
    }
    const s = await applyApproval(deps.tx, { provider: input.provider, approved: r.payment, source: "RETURN" }, deps.policy);
    if (s.kind === "sold") return { ...at, outcome: "PAID" };
    if (s.kind === "already_applied") return { ...at, outcome: "PAID" };
    if (s.kind === "refused") {
      console.error(`[payment-return] approval not applied payment=${t1.paymentId} reason=${s.reason}`);
      return { ...at, outcome: "CONFIRMING" };
    }
    return { ...at, outcome: "REVIEW" };
  } catch (e) {
    console.error(`[payment-return] confirm step failed payment=${t1.paymentId}:`, e instanceof Error ? e.name : typeof e);
    return { ...at, outcome: "CONFIRMING" };
  }
}

async function cancelReadyBody(tx: SqlExecutor, a: AttemptRef, code: string | null): Promise<boolean> {
  const locked = await lockOrderForPayment(tx, a.orderId);
  if (!locked) return false;
  const payments = await lockOrderPayments(tx, a.orderId);
  const p = payments.find((x) => x.id === a.paymentId);
  if (!p || p.status !== "READY") return false;
  const r = await tx<{ id: string }>(
    `UPDATE "payments" SET "status" = 'CANCELED', "canceled_at" = now(), "updated_at" = now() WHERE "id" = $1::uuid AND "status" = 'READY' RETURNING "id"`,
    [a.paymentId],
  );
  if (r.length !== 1) throw new Error("fail return: READY attempt changed under lock");
  const token = code !== null && CODE_TOKEN.test(code) ? code : "UNCLASSIFIED";
  await tx(`INSERT INTO "payment_status_logs" ("payment_id", "from_status", "to_status", "source", "note") VALUES ($1::uuid, 'READY', 'CANCELED', 'RETURN', $2)`, [
    a.paymentId,
    `fail return: ${token}`,
  ]);
  return true;
}

export async function processFailReturn(deps: { tx: BookingTxDeps }, input: FailReturnInput): Promise<ReturnResult> {
  const a = await resolveAttempt(deps, input.provider, input.merchantPaymentRef, input.bindingHash, input.nonce);
  if ("kind" in a) return a;
  // Authority to cancel: the order's binding cookie, or the attempt's own return nonce (verified above). Neither →
  // nothing changes (forgery / race with success).
  if (input.bindingHash === null && input.nonce === null) return { kind: "order", orderId: a.orderId, paymentId: a.paymentId, outcome: "NOT_STARTED" };
  await runBookingTx(deps.tx, { name: "payment.return.fail", fn: (tx) => cancelReadyBody(tx, a, input.code) });
  return { kind: "order", orderId: a.orderId, paymentId: a.paymentId, outcome: "NOT_STARTED" };
}
