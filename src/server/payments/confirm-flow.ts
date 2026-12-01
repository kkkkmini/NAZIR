/**
 * Success-return processing: Tx1 → COMMIT → PG confirm (outside any transaction) → Tx2 (Step 6 unit 5;
 * DATABASE §11.6, ARCHITECTURE §5.2/§5.2a, API §4.7, A-001~A-003, A-031, A-055).
 *
 *   1. enterConfirm (Tx1): validates the browser values against the DB (A-055: a forged amount changes nothing),
 *      stores the payment key, CONFIRMING + 3-minute protection, COMMIT. Only a `confirming` outcome allows step 2.
 *      A duplicate return of an attempt that is already CONFIRMING with the SAME payment key, inside its protection
 *      window, resumes at step 2 (same idempotency key ⇒ the PG returns its first answer — A-031 "같은 멱등 키 재시도").
 *   2. provider.confirm with the DB amount, the stored merchant reference and paymentKey, and the attempt's fixed
 *      idempotency key. No DB transaction or row lock is held while it runs.
 *   3. APPROVED      → applyApproval (normal sale / review / EXCESS — units 3b–3d, unchanged)
 *      DECLINED      → settleProvenFailure (planFailure: FAILED, order PENDING or EXPIRED)
 *      INDETERMINATE → nothing is written: payment CONFIRMING, seats protected, no new payment; Tx3 moves it to
 *                      UNKNOWN once the protection elapses and recovery (Unit 6) looks it up by payment key.
 *   A thrown error in step 3 (e.g. the DB is down after the PG approved) is treated like INDETERMINATE: the approval
 *   exists only at the PG, the payment stays protected, recovery finds it by payment key. Nothing is ever failed by a
 *   timeout, a missing answer or the browser.
 * The caller only learns the order id to redirect to; the result page shows the DB state.
 */
import type { BookingTxDeps } from "../booking/tx";
import type { SqlExecutor } from "../db/sql";
import { runBookingTx } from "../booking/tx";
import type { PaymentProvider, ProviderConfirmResult } from "./providers/types";
import type { ApprovalPolicy } from "./state-machine";
import { enterConfirm, type Tx1Input, type Tx1RefusalReason } from "./tx1";
import { settleProvenFailure } from "./tx2-failure";
import { applyApproval } from "./tx2-sale";

export interface ConfirmFlowDeps {
  tx: BookingTxDeps;
  provider: PaymentProvider;
  policy: ApprovalPolicy;
}

export type ConfirmFlowResult =
  | { kind: "approved"; orderId: string; paymentId: string; outcome: string }
  | { kind: "declined"; orderId: string; paymentId: string; orderStatus: string }
  | { kind: "indeterminate"; orderId: string; paymentId: string; reason: string }
  | { kind: "refused"; orderId: string | null; reason: Tx1RefusalReason | "NOT_RESUMABLE" };

/** One fixed confirm idempotency key per payment attempt (Toss: ≤ 300 chars, valid 15 days). Never random per call. */
export function confirmIdempotencyKey(paymentId: string): string {
  return `nazir-confirm-${paymentId}`;
}

interface Attempt {
  orderId: string;
  paymentId: string;
  merchantPaymentRef: string;
  providerPaymentId: string;
  amount: bigint;
}

/** Duplicate return: resumable only if the attempt is CONFIRMING with this key and amount, inside its protection. */
async function resumable(deps: BookingTxDeps, input: Tx1Input): Promise<Attempt | null> {
  return runBookingTx(deps, {
    name: "payment.confirm.resume-check",
    fn: async (tx: SqlExecutor) => {
      const [r] = await tx<{ id: string; order_id: string; requested_amount: string; ok: boolean }>(
        `SELECT p."id", p."order_id", p."requested_amount"::text AS "requested_amount",
                (p."status" = 'CONFIRMING' AND o."status" = 'PAYMENT_CONFIRMING' AND o."confirm_protected_until" > clock_timestamp()) AS "ok"
           FROM "payments" p JOIN "orders" o ON o."id" = p."order_id"
          WHERE p."merchant_payment_ref" = $1 AND p."provider" = $2 AND p."provider_payment_id" = $3`,
        [input.merchantPaymentRef, input.provider, input.providerPaymentId],
      );
      if (!r || !r.ok || BigInt(r.requested_amount) !== input.amount) return null;
      return { orderId: r.order_id, paymentId: r.id, merchantPaymentRef: input.merchantPaymentRef, providerPaymentId: input.providerPaymentId, amount: BigInt(r.requested_amount) };
    },
  });
}

export async function processSuccessReturn(deps: ConfirmFlowDeps, input: Tx1Input): Promise<ConfirmFlowResult> {
  const t1 = await enterConfirm(deps.tx, input);
  let attempt: Attempt;
  if (t1.kind === "confirming") {
    attempt = { orderId: t1.orderId, paymentId: t1.paymentId, merchantPaymentRef: t1.merchantPaymentRef, providerPaymentId: t1.providerPaymentId, amount: t1.amount };
  } else {
    const resume = t1.reason === "PAYMENT_NOT_READY" || t1.reason === "ORDER_NOT_PENDING" ? await resumable(deps.tx, input) : null;
    if (!resume) return { kind: "refused", orderId: t1.orderId, reason: t1.reason };
    attempt = resume;
  }

  // Tx1 has committed. From here no transaction is open until the provider answers.
  let result: ProviderConfirmResult;
  try {
    result = await deps.provider.confirm({
      providerPaymentId: attempt.providerPaymentId,
      merchantPaymentRef: attempt.merchantPaymentRef,
      amount: attempt.amount,
      idempotencyKey: confirmIdempotencyKey(attempt.paymentId),
    });
  } catch (e) {
    console.error("[payment-confirm] provider call failed:", e instanceof Error ? e.name : typeof e);
    return { kind: "indeterminate", orderId: attempt.orderId, paymentId: attempt.paymentId, reason: "provider_exception" };
  }

  try {
    if (result.kind === "APPROVED") {
      if(result.payment.providerPaymentId!==attempt.providerPaymentId||result.payment.merchantPaymentRef!==attempt.merchantPaymentRef)
        return {kind:"indeterminate",orderId:attempt.orderId,paymentId:attempt.paymentId,reason:"approval_binding_mismatch"};
      const r = await applyApproval(deps.tx, { provider: deps.provider.name, approved: result.payment, source: "RETURN" }, deps.policy);
      if (r.kind === "refused") console.error(`[payment-confirm] approval not applied: ${r.reason} payment=${attempt.paymentId}`);
      return { kind: "approved", orderId: attempt.orderId, paymentId: attempt.paymentId, outcome: r.kind === "refused" ? `refused:${r.reason}` : r.kind };
    }
    let expired = false;
    if (deps.provider.name === "TOSS" && result.kind === "INDETERMINATE" && result.reason === "expired") {
      const lookup = await deps.provider.getPaymentByKey({ providerPaymentId: attempt.providerPaymentId });
      expired = lookup.kind === "REPORTED" && lookup.state === "ABORTED"
        && lookup.providerPaymentId === attempt.providerPaymentId
        && lookup.merchantPaymentRef === attempt.merchantPaymentRef
        && lookup.amount === attempt.amount && lookup.currency === "KRW"
        && typeof lookup.merchantId === "string" && deps.policy.expectedMerchantIds.includes(lookup.merchantId);
    }
    if (result.kind === "DECLINED" || expired) {
      const r = await settleProvenFailure(deps.tx, {
        provider: deps.provider.name,
        merchantPaymentRef: attempt.merchantPaymentRef,
        providerPaymentId: attempt.providerPaymentId,
        evidence: result.kind === "DECLINED" ? { kind: "PROVIDER_DECLINED", code: result.code } : { kind: "PROVIDER_REPORTED", state: "ABORTED" },
        source: "RETURN",
      });
      if (r.kind === "refused") {
        console.error(`[payment-confirm] decline not applied: ${r.reason} payment=${attempt.paymentId}`);
        return { kind: "indeterminate", orderId: attempt.orderId, paymentId: attempt.paymentId, reason: `decline_refused:${r.reason}` };
      }
      return { kind: "declined", orderId: attempt.orderId, paymentId: attempt.paymentId, orderStatus: r.orderStatus };
    }
    console.warn(`[payment-confirm] indeterminate: ${result.reason} payment=${attempt.paymentId}`);
    return { kind: "indeterminate", orderId: attempt.orderId, paymentId: attempt.paymentId, reason: result.reason };
  } catch (e) {
    // The PG answered but recording it failed: the payment stays CONFIRMING (protected); recovery re-reads the PG.
    console.error(`[payment-confirm] recording the provider result failed (${result.kind}):`, e instanceof Error ? e.name : typeof e);
    return { kind: "indeterminate", orderId: attempt.orderId, paymentId: attempt.paymentId, reason: "record_failed" };
  }
}
