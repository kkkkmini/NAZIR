/**
 * Tx3 — confirm protection elapsed (Step 6 unit 3a, DATABASE §11.6 Tx3, §12.1, §12.2, D-003, A-003).
 *
 * ONE short booking transaction per order:
 *   1. purchase_quotas FOR UPDATE → 2. orders FOR UPDATE → 3. payments of the order FOR UPDATE (id order)
 *   — DB decision instant (clock_timestamp, read once under the locks) —
 *   `planTx3`: order PAYMENT_CONFIRMING + its one payment CONFIRMING + instant ≥ confirm_protected_until
 *   writes: orders PAYMENT_CONFIRMING → PAYMENT_UNKNOWN, payments CONFIRMING → UNKNOWN (unknown_since = instant),
 *   payment_status_logs + order_status_logs (source SYSTEM: no provider was asked). COMMIT.
 *
 * What Tx3 never does (D-003: the elapsed window is not evidence of anything):
 *   - touch a hold or a seat — holds stay CONFIRMING (seats protected, not resold), the counter is unchanged;
 *   - fail or release anything;
 *   - set next_requery_at or schedule a requery: the retry schedule is undecided (Q-003); no worker exists yet.
 * Idempotent and safe to run concurrently: the second caller finds the payment already UNKNOWN (NOT_CONFIRMING) and
 * writes nothing. A late Tx3 for a payment that already became SUCCEEDED / FAILED / UNKNOWN changes nothing.
 * No provider call; this module does not import a provider.
 */
import { runBookingTx, type BookingTxDeps } from "../booking/tx";
import type { SqlExecutor } from "../db/sql";
import { planTx3 } from "./state-machine";
import { UUID, lockOrderForPayment, lockOrderPayments, planningInstant, readDecisionInstant, readOrderHolds } from "./tx-common";

export type Tx3Outcome =
  | { kind: "unknown"; orderId: string; paymentId: string; decidedAt: Date }
  | { kind: "not_found"; orderId: string }
  | { kind: "not_due"; orderId: string; paymentId: string; decidedAt: Date; confirmProtectedUntil: Date | null }
  /** The order is not (or no longer) waiting for a confirm result with a CONFIRMING payment. Nothing written. */
  | { kind: "not_confirming"; orderId: string; orderStatus: string; paymentStatuses: string[] }
  /** Rows the documented transitions cannot produce: left untouched and reported, never forced. */
  | { kind: "inconsistent"; orderId: string };

async function tx3Body(tx: SqlExecutor, orderId: string): Promise<Tx3Outcome> {
  const locked = await lockOrderForPayment(tx, orderId);
  if (!locked) return { kind: "not_found", orderId };
  const order = locked.snapshot;
  const payments = await lockOrderPayments(tx, orderId);
  const confirming = payments.filter((p) => p.status === "CONFIRMING");
  const statuses = payments.map((p) => p.status);
  if (order.status !== "PAYMENT_CONFIRMING" || confirming.length === 0) return { kind: "not_confirming", orderId, orderStatus: order.status, paymentStatuses: statuses };
  const payment = confirming[0];
  const holds = await readOrderHolds(tx, orderId);
  const instant = await readDecisionInstant(tx, orderId, "confirm_protected_until");

  const plan = planTx3(order, payment, payments, holds, planningInstant(instant.at, order.confirmProtectedUntil, instant.due));
  if (!plan.ok) {
    if (plan.reason === "NOT_DUE") return { kind: "not_due", orderId, paymentId: payment.id, decidedAt: instant.at, confirmProtectedUntil: order.confirmProtectedUntil };
    if (plan.reason === "NOT_CONFIRMING") return { kind: "not_confirming", orderId, orderStatus: order.status, paymentStatuses: statuses };
    console.error(`[payment-tx3] order left untouched: inconsistent state order=${orderId}`);
    return { kind: "inconsistent", orderId };
  }

  const [o] = await tx<{ id: string }>(
    `UPDATE "orders" SET "status" = 'PAYMENT_UNKNOWN', "updated_at" = now()
      WHERE "id" = $1::uuid AND "status" = 'PAYMENT_CONFIRMING' AND "confirm_protected_until" <= $2::timestamptz RETURNING "id"`,
    [orderId, instant.sql],
  );
  if (!o) throw new Error("tx3: order precondition lost under lock");
  const p = await tx<{ id: string }>(
    `UPDATE "payments" SET "status" = 'UNKNOWN', "unknown_since" = $2::timestamptz, "updated_at" = now()
      WHERE "id" = $1::uuid AND "status" = 'CONFIRMING' RETURNING "id"`,
    [payment.id, instant.sql],
  );
  if (p.length !== 1) throw new Error("tx3: payment precondition lost under lock");
  await tx(`INSERT INTO "payment_status_logs" ("payment_id", "from_status", "to_status", "source", "note") VALUES ($1::uuid, 'CONFIRMING', 'UNKNOWN', 'SYSTEM', 'tx3 confirm protection elapsed')`, [payment.id]);
  await tx(`INSERT INTO "order_status_logs" ("order_id", "from_status", "to_status", "source", "note") VALUES ($1::uuid, 'PAYMENT_CONFIRMING', 'PAYMENT_UNKNOWN', 'SYSTEM', 'tx3 confirm protection elapsed')`, [orderId]);
  return { kind: "unknown", orderId, paymentId: payment.id, decidedAt: instant.at };
}

/** Tx3 for one order. The caller (a later recovery unit) chooses which orders to visit; this unit has no scheduler. */
export async function markConfirmUnknown(deps: BookingTxDeps, orderId: string): Promise<Tx3Outcome> {
  if (typeof orderId !== "string" || !UUID.test(orderId)) return { kind: "not_found", orderId };
  return runBookingTx(deps, { name: "payment.tx3", fn: (tx) => tx3Body(tx, orderId) });
}
