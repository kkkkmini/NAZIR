/**
 * Tx2 failure — a confirm-started payment whose failure is PROVEN (DATABASE §11.6 "실패 확정", §12.1–§12.3; A-031;
 * Step 6 unit 5). Applies the existing pure planner `planFailure`; no new policy:
 *   evidence  PROVIDER_DECLINED (confirm said DECLINED) or PROVIDER_REPORTED ABORTED / EXPIRED (lookup, Unit 6).
 *             Timeouts, 5xx, NOT_FOUND, a fail-URL visit, the 3-minute window elapsing … are NOT evidence: planFailure
 *             refuses them and nothing is written.
 *   writes    payment CONFIRMING/UNKNOWN → FAILED (failed_at, failure_code = provider code only), order
 *             PAYMENT_CONFIRMING/UNKNOWN → PENDING (confirm_protected_until cleared), holds CONFIRMING → ACTIVE,
 *             payment + order status logs. hold_expires_at is NOT changed (no extension, D-002).
 *   expired   if the hold time is already over (planFailure → EXPIRED), the same writes are committed and then the
 *             Step 5 expireOrder ends the order in its own transaction (holds EXPIRED, quota −n, outbox), exactly like
 *             Tx1's EXPIRE_ORDER disposition. A crash between the two leaves a past-due PENDING order, which the expiry
 *             job ends — never a released seat with a live payment.
 * Lock order: quota → order → payments → session_seats (id order) → holds (as Tx1, because CONFIRMING → ACTIVE is a
 * live → live hold change the hold trigger does not lock for). Idempotent: a payment already FAILED / SUCCEEDED, or an
 * order no longer confirming, is reported and left untouched.
 */
import { lockSeatsSorted } from "../booking/locks";
import { expireOrder, type ExpireOutcome } from "../booking/order-lifecycle";
import { runBookingTx, type BookingTxDeps } from "../booking/tx";
import type { SqlExecutor } from "../db/sql";
import { planFailure, type FailureEvidence, type FailureRejection } from "./state-machine";
import { MERCHANT_PAYMENT_REF, type PaymentProviderName } from "./providers/types";
import { lockOrderForPayment, lockOrderPayments, planningInstant, readDecisionInstant, readOrderHolds } from "./tx-common";

export type FailureSource = "RETURN" | "PG_REQUERY";

export interface FailureInput {
  provider: PaymentProviderName;
  merchantPaymentRef: string;
  /** The payment key the failure is about — must be the one Tx1 stored on this attempt. */
  providerPaymentId: string;
  evidence: Exclude<FailureEvidence, { kind: "ADMIN_EVIDENCE" }>;
  source: FailureSource;
  /** Fence negative observations made by the recovery worker. */
  recoveryClaim?:{token:string;previousCount:number};
}

export type FailureOutcome =
  | { kind: "failed"; orderId: string; paymentId: string; orderStatus: "PENDING" | "EXPIRED"; expiry?: ExpireOutcome }
  | { kind: "refused"; reason: FailureRejection | "PAYMENT_NOT_FOUND" | "PROVIDER_MISMATCH" | "WRONG_PAYMENT" | "INVALID_INPUT" | "STALE_RECOVERY_CLAIM"; orderId: string | null; paymentId: string | null; paymentStatus: string | null; orderStatus: string | null };

/** Provider error code as stored: printable, ≤ 100 chars (payments.failure_code); anything else becomes a fixed token. */
function failureCode(e: FailureInput["evidence"]): string {
  const raw = e.kind === "PROVIDER_DECLINED" ? e.code : `REPORTED_${e.state}`;
  return /^[A-Za-z0-9_.-]{1,100}$/.test(raw) ? raw : "PROVIDER_DECLINED";
}

type Refused = Extract<FailureOutcome, { kind: "refused" }>;
const refused = (reason: Refused["reason"], c: Partial<Omit<Refused, "kind" | "reason">> = {}): Refused => ({
  kind: "refused",
  reason,
  orderId: c.orderId ?? null,
  paymentId: c.paymentId ?? null,
  paymentStatus: c.paymentStatus ?? null,
  orderStatus: c.orderStatus ?? null,
});

async function body(tx: SqlExecutor, input: FailureInput): Promise<FailureOutcome | { kind: "failed_then_expire"; orderId: string; paymentId: string }> {
  const [found] = await tx<{ id: string; order_id: string }>(`SELECT "id", "order_id" FROM "payments" WHERE "merchant_payment_ref" = $1`, [input.merchantPaymentRef]);
  if (!found) return refused("PAYMENT_NOT_FOUND");
  const locked = await lockOrderForPayment(tx, found.order_id);
  if (!locked) return refused("INCONSISTENT_STATE", { paymentId: found.id });
  const order = locked.snapshot;
  const payments = await lockOrderPayments(tx, order.id);
  const payment = payments.find((p) => p.id === found.id);
  const ctx = { orderId: order.id, paymentId: found.id, orderStatus: order.status, paymentStatus: payment?.status ?? null };
  if (!payment) return refused("INCONSISTENT_STATE", ctx);
  if (payment.provider !== input.provider) return refused("PROVIDER_MISMATCH", ctx);
  if (payment.providerPaymentId !== input.providerPaymentId) return refused("WRONG_PAYMENT", ctx);

  const items = await tx<{ session_seat_id: string }>(`SELECT "session_seat_id" FROM "order_items" WHERE "order_id" = $1::uuid ORDER BY "id"`, [order.id]);
  if (items.length > 0) await lockSeatsSorted(tx, items.map((i) => i.session_seat_id));
  const holds = await readOrderHolds(tx, order.id);
  const instant = await readDecisionInstant(tx, order.id, "hold_expires_at");
  if(input.recoveryClaim&&payment.status==="UNKNOWN"){
    const [current]=await tx<{valid:boolean}>("SELECT EXISTS(SELECT 1 FROM payments WHERE id=$1::uuid AND status='UNKNOWN' AND next_requery_at=$2::timestamptz AND next_requery_at>clock_timestamp() AND requery_count=$3::int+1) AS valid",[payment.id,input.recoveryClaim.token,input.recoveryClaim.previousCount]);
    if(!current?.valid)return refused("STALE_RECOVERY_CLAIM",ctx);
  }
  const plan = planFailure(order, payment, payments, holds, input.evidence, planningInstant(instant.at, order.holdExpiresAt, instant.due));
  if (!plan.ok) return refused(plan.reason, ctx);

  const code = failureCode(input.evidence);
  const note = input.evidence.kind === "PROVIDER_DECLINED" ? "confirm declined" : `provider reported ${input.evidence.state}`;
  const p = await tx<{ id: string }>(
    `UPDATE "payments" SET "status" = 'FAILED', "failed_at" = $3::timestamptz, "failure_code" = $4, "updated_at" = now()
      WHERE "id" = $1::uuid AND "status" = $2 RETURNING "id"`,
    [payment.id, payment.status, instant.sql, code],
  );
  if (p.length !== 1) throw new Error("tx2-failure: payment precondition lost under lock");
  const o = await tx<{ id: string }>(
    `UPDATE "orders" SET "status" = 'PENDING', "confirm_protected_until" = NULL, "updated_at" = now() WHERE "id" = $1::uuid AND "status" = $2 RETURNING "id"`,
    [order.id, order.status],
  );
  if (o.length !== 1) throw new Error("tx2-failure: order precondition lost under lock");
  const h = await tx<{ id: string }>(
    `UPDATE "seat_holds" SET "status" = 'ACTIVE', "updated_at" = now() WHERE "order_id" = $1::uuid AND "status" = 'CONFIRMING' RETURNING "id"`,
    [order.id],
  );
  const planned = new Set(plan.holds.map((x) => x.id));
  if (h.length !== planned.size || h.some((x) => !planned.has(x.id))) throw new Error("tx2-failure: hold set changed under lock");
  await tx(`INSERT INTO "payment_status_logs" ("payment_id", "from_status", "to_status", "source", "note") VALUES ($1::uuid, $2, 'FAILED', $3, $4)`, [
    payment.id,
    payment.status,
    input.source,
    note,
  ]);
  await tx(`INSERT INTO "order_status_logs" ("order_id", "from_status", "to_status", "source", "note") VALUES ($1::uuid, $2, 'PENDING', $3, $4)`, [
    order.id,
    order.status,
    input.source,
    note,
  ]);
  if (plan.order.to === "EXPIRED") return { kind: "failed_then_expire", orderId: order.id, paymentId: payment.id };
  return { kind: "failed", orderId: order.id, paymentId: payment.id, orderStatus: "PENDING" };
}

export async function settleProvenFailure(deps: BookingTxDeps, input: FailureInput): Promise<FailureOutcome> {
  if (
    (input.provider !== "MOCK" && input.provider !== "TOSS") ||
    !MERCHANT_PAYMENT_REF.test(input.merchantPaymentRef) ||
    typeof input.providerPaymentId !== "string" ||
    input.providerPaymentId.length === 0 ||
    (input.source !== "RETURN" && input.source !== "PG_REQUERY")
  )
    return refused("INVALID_INPUT");
  const r = await runBookingTx(deps, { name: "payment.tx2.failure", fn: (tx) => body(tx, input) });
  if (r.kind !== "failed_then_expire") return r;
  const expiry = await expireOrder(deps, r.orderId, "SYSTEM");
  return { kind: "failed", orderId: r.orderId, paymentId: r.paymentId, orderStatus: "EXPIRED", expiry };
}
