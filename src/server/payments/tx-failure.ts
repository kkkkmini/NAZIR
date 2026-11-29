/**
 * Payment failure — apply PROVIDER evidence that a confirm-started payment failed (Step 6 1차-A, DATABASE §11.6 Tx2
 * failure branch, §12.1, D-002, D-003, A-031). Only evidence the state machine accepts (`planFailure`):
 *   PROVIDER_DECLINED  confirm answered DECLINED
 *   PROVIDER_REPORTED  lookup reported ABORTED / EXPIRED (its exact meaning for a 결제창형 lookup is still a sandbox item)
 * Timeouts, 5xx, NOT_FOUND, UNREADABLE, INDETERMINATE, the 3-minute window and admin evidence are NOT failure evidence
 * (D-003, D3 of the 2026-11-29 decision): `planFailure` refuses them and nothing is written.
 *
 * ONE booking transaction, global lock order (§13.2): 1. purchase_quotas → 2. orders → 3. the order's payments (id order)
 * → holds (by UPDATE). Decision time = DB clock read once after the locks (same rule as Tx1 / Tx3).
 *   hold time left : payment CONFIRMING/UNKNOWN → FAILED, order → PENDING (confirm_protected_until cleared), holds
 *                    CONFIRMING → ACTIVE (live → live on the same seat: no seat lock needed, migration S2 guard A),
 *                    quota unchanged — the buyer may start a new attempt before hold_expires_at (unchanged).
 *   hold time over : payment → FAILED, order → EXPIRED (closed_at), holds → EXPIRED, counted_seats -= n, outbox
 *                    ORDER_EXPIRED — the same writes and payload as Step 5 expireOrder.
 * Idempotent: a second call finds the payment no longer CONFIRMING/UNKNOWN and writes nothing. No provider call; only a
 * fixed failure token is stored (never the PG message).
 */
import type { SqlExecutor } from "../db/sql";
import { runBookingTx, type BookingTxDeps } from "../booking/tx";
import { planFailure, type FailureEvidence, type FailureRejection } from "./state-machine";
import { UUID, lockOrderForPayment, lockOrderPayments, planningInstant, readDecisionInstant, readOrderHolds } from "./tx-common";

export type FailureSource = "RETURN" | "PG_REQUERY";

export interface FailureInput {
  paymentId: string;
  evidence: FailureEvidence;
  source: FailureSource;
}

export type FailureOutcome =
  | { kind: "failed"; orderId: string; paymentId: string; orderStatus: "PENDING" | "EXPIRED"; releasedSeats: number; decidedAt: Date }
  | { kind: "not_found"; paymentId: string }
  | { kind: "refused"; reason: FailureRejection; orderId: string; paymentId: string; detail?: string };

/** Fixed, non-sensitive token stored in payments.failure_code. Never the provider message. */
const FAILURE_CODE = /^[A-Z0-9_]{1,64}$/;
function failureCodeOf(e: FailureEvidence): string {
  if (e.kind === "PROVIDER_DECLINED") return FAILURE_CODE.test(e.code) ? `DECLINED:${e.code}`.slice(0, 100) : "DECLINED";
  if (e.kind === "PROVIDER_REPORTED") return `REPORTED:${e.state}`;
  return "ADMIN";
}

async function failureBody(tx: SqlExecutor, orderId: string, input: FailureInput): Promise<FailureOutcome> {
  const locked = await lockOrderForPayment(tx, orderId);
  if (!locked) return { kind: "not_found", paymentId: input.paymentId };
  const order = locked.snapshot;
  const payments = await lockOrderPayments(tx, orderId);
  const payment = payments.find((p) => p.id === input.paymentId);
  if (!payment) return { kind: "not_found", paymentId: input.paymentId };
  const holds = await readOrderHolds(tx, orderId);
  const instant = await readDecisionInstant(tx, orderId, "hold_expires_at");

  const plan = planFailure(order, payment, payments, holds, input.evidence, planningInstant(instant.at, order.holdExpiresAt, instant.due));
  if (!plan.ok) return { kind: "refused", reason: plan.reason, orderId, paymentId: payment.id, ...(plan.detail ? { detail: plan.detail } : {}) };

  const toPending = plan.order.to === "PENDING";
  const code = failureCodeOf(input.evidence);
  const p = await tx<{ id: string }>(
    `UPDATE "payments" SET "status" = 'FAILED', "failed_at" = $3::timestamptz, "failure_code" = $4, "updated_at" = now()
      WHERE "id" = $1::uuid AND "status" = $2 RETURNING "id"`,
    [payment.id, plan.payment.from, instant.sql, code],
  );
  if (p.length !== 1) throw new Error("payment failure: payment precondition lost under lock");
  await tx(`INSERT INTO "payment_status_logs" ("payment_id", "from_status", "to_status", "source", "note") VALUES ($1::uuid, $2, 'FAILED', $3, $4)`, [
    payment.id,
    plan.payment.from,
    input.source,
    code,
  ]);

  const holdTo = toPending ? "ACTIVE" : "EXPIRED";
  const h = await tx<{ id: string }>(
    toPending
      ? `UPDATE "seat_holds" SET "status" = 'ACTIVE', "updated_at" = now() WHERE "order_id" = $1::uuid AND "status" = 'CONFIRMING' RETURNING "id"`
      : `UPDATE "seat_holds" SET "status" = 'EXPIRED', "ended_at" = now(), "updated_at" = now() WHERE "order_id" = $1::uuid AND "status" = 'CONFIRMING' RETURNING "id"`,
    [orderId],
  );
  if (h.length !== plan.holds.length) throw new Error(`payment failure: expected ${plan.holds.length} CONFIRMING holds → ${holdTo}, got ${h.length}`);

  if (toPending) {
    const o = await tx<{ id: string }>(
      `UPDATE "orders" SET "status" = 'PENDING', "confirm_protected_until" = NULL, "updated_at" = now()
        WHERE "id" = $1::uuid AND "status" = $2 RETURNING "id"`,
      [orderId, plan.order.from],
    );
    if (o.length !== 1) throw new Error("payment failure: order precondition lost under lock");
  } else {
    if (plan.releaseQuotaSeats > 0) {
      await tx(
        `UPDATE "purchase_quotas" SET "counted_seats" = "counted_seats" - $3::int, "version" = "version" + 1, "updated_at" = now()
          WHERE "identity_subject_id" = $1::uuid AND "show_session_id" = $2::uuid`,
        [locked.identitySubjectId, locked.showSessionId, plan.releaseQuotaSeats],
      );
    }
    const o = await tx<{ id: string }>(
      `UPDATE "orders" SET "status" = 'EXPIRED', "closed_at" = now(), "updated_at" = now() WHERE "id" = $1::uuid AND "status" = $2 RETURNING "id"`,
      [orderId, plan.order.from],
    );
    if (o.length !== 1) throw new Error("payment failure: order precondition lost under lock");
    await tx(
      `INSERT INTO "outbox_events" ("event_type", "aggregate_type", "aggregate_id", "aggregate_version", "payload", "status")
       SELECT 'ORDER_EXPIRED', 'ORDER', $1::uuid, COALESCE(max("aggregate_version"), 0) + 1, $2::jsonb, 'PENDING'
         FROM "outbox_events" WHERE "aggregate_type" = 'ORDER' AND "aggregate_id" = $1::uuid`,
      [orderId, JSON.stringify({ orderNumber: locked.orderNumber, status: "EXPIRED", releasedSeats: plan.releaseQuotaSeats })],
    );
  }
  await tx(`INSERT INTO "order_status_logs" ("order_id", "from_status", "to_status", "source", "note") VALUES ($1::uuid, $2, $3, $4, $5)`, [
    orderId,
    plan.order.from,
    plan.order.to,
    input.source,
    `payment failed (${code})`,
  ]);
  return {
    kind: "failed",
    orderId,
    paymentId: payment.id,
    orderStatus: toPending ? "PENDING" : "EXPIRED",
    releasedSeats: plan.releaseQuotaSeats,
    decidedAt: instant.at,
  };
}

/** Apply failure evidence to one payment. The payment's order is read without a lock first (immutable), as Tx1 does. */
export async function applyPaymentFailure(deps: BookingTxDeps, input: FailureInput): Promise<FailureOutcome> {
  if (typeof input?.paymentId !== "string" || !UUID.test(input.paymentId)) return { kind: "not_found", paymentId: String(input?.paymentId) };
  return runBookingTx(deps, {
    name: "payment.failure",
    fn: async (tx) => {
      const [ref] = await tx<{ order_id: string }>(`SELECT "order_id" FROM "payments" WHERE "id" = $1::uuid`, [input.paymentId]);
      if (!ref) return { kind: "not_found", paymentId: input.paymentId } satisfies FailureOutcome;
      return failureBody(tx, ref.order_id, input);
    },
  });
}
