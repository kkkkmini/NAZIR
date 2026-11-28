/**
 * Tx1 — confirm entry (Step 6 unit 3a, DATABASE §11.6 Tx1, ARCHITECTURE §6.2, D-003, A-001~A-003, A-055).
 *
 * ONE short booking transaction, run when the buyer comes back from the payment window with
 * (merchant reference = Toss `orderId`, provider payment key = Toss `paymentKey`, amount):
 *
 *   0. find the attempt by merchant reference (unique) and its order's (subject, session) — no lock, both immutable
 *   1. purchase_quotas FOR UPDATE → 2. orders FOR UPDATE → 3. payments of the order FOR UPDATE (id order)
 *   5. session_seats of the order's items FOR UPDATE (id ascending, Step 5 lockSeatsSorted)
 *   — DB decision instant (clock_timestamp, read once under the locks) —
 *   decide with the pure planner `planTx1` + the checks it cannot see (item ↔ hold coverage, seat state, key ownership)
 *   writes (only on success): orders PENDING → PAYMENT_CONFIRMING (confirm_protected_until = instant + 3 min),
 *   payments READY → CONFIRMING (provider_payment_id, confirm_started_at), 6. seat_holds ACTIVE → CONFIRMING,
 *   payment_status_logs + order_status_logs (source RETURN). COMMIT.
 *
 * Why session_seats are locked although the holds stay live: the hold trigger (seat_holds_live_seat_guard) does NOT
 * lock or check the seat for a live → live change on the same seat (ACTIVE → CONFIRMING), so without step 5 the seat
 * check below would be a plain read that a concurrent seat writer could invalidate before COMMIT. Locking at step 5 is
 * the documented position (§13.2) and the Step 5 helper; a concurrent order creation for the same seat either waits for
 * this transaction and then fails on the live-hold unique index, or holds the seat first and fails on the existing
 * committed hold — no lock cycle (TX1-11).
 *
 * Every refusal writes NOTHING (NO_CHANGE: A-055 amount mismatch, stale / replayed / replaced attempt, wrong key,
 * missing or non-ACTIVE hold, inconsistent rows). An expired hold returns EXPIRE_ORDER: the transaction itself writes
 * nothing and the caller-facing function then runs Step 5 `expireOrder` in its OWN transaction (§11.6 step 3).
 *
 * The provider (PG confirm) is NEVER called here, and this module does not import a provider: the caller calls
 * `PaymentProvider.confirm` only after `enterConfirm` returned `confirming`, i.e. after COMMIT. That call is a later
 * unit; this unit stores the payment key and protects the state before any external call.
 */
import { expireOrder, type ExpireOutcome } from "../booking/order-lifecycle";
import { lockSeatsSorted } from "../booking/locks";
import { runBookingTx, type BookingTxDeps } from "../booking/tx";
import type { SqlExecutor } from "../db/sql";
import { AppError } from "../lib/errors";
import { CONFIRM_PROTECTION_MS, planTx1, type Tx1Disposition, type Tx1Rejection } from "./state-machine";
import { MAX_PROVIDER_PAYMENT_ID_LENGTH, MERCHANT_PAYMENT_REF, type PaymentProviderName } from "./providers/types";
import { lockOrderForPayment, lockOrderPayments, planningInstant, readDecisionInstant, readOrderHolds } from "./tx-common";

export interface Tx1Input {
  /** `payments.provider` of the return route (`/payments/return/{provider}`). */
  provider: PaymentProviderName;
  /** Toss `orderId` from the success URL = payments.merchant_payment_ref. */
  merchantPaymentRef: string;
  /** Toss `paymentKey` from the success URL — stored before confirm. */
  providerPaymentId: string;
  /** Toss `amount` from the success URL. Compared with the DB, never trusted (A-055). */
  amount: bigint;
}

/** planTx1 reasons plus the checks done here. */
export type Tx1RefusalReason =
  | Tx1Rejection
  | "INVALID_INPUT" //        malformed return parameters: no DB access at all
  | "PAYMENT_NOT_FOUND" //    no attempt with this merchant reference
  | "PROVIDER_MISMATCH" //    the attempt belongs to another provider
  | "PAYMENT_KEY_CONFLICT"; // the payment key is already stored on another attempt (any order)

export type Tx1Outcome =
  | {
      kind: "confirming";
      orderId: string;
      paymentId: string;
      merchantPaymentRef: string;
      providerPaymentId: string;
      /** The DB amount (= orders.total_amount) — the only amount a later confirm may send. */
      amount: bigint;
      decidedAt: Date;
      confirmProtectedUntil: Date;
    }
  | {
      kind: "refused";
      reason: Tx1RefusalReason;
      disposition: Tx1Disposition;
      orderId: string | null;
      paymentId: string | null;
      /** Statuses read under the locks (null when nothing was found / read). */
      paymentStatus: string | null;
      orderStatus: string | null;
      /** Only for EXPIRE_ORDER: what the separate Step 5 expireOrder transaction did. */
      expiry?: ExpireOutcome;
    };

const PROVIDERS: readonly PaymentProviderName[] = ["MOCK", "TOSS"];

/** Shape check of the browser-supplied values. Never throws. */
export function validTx1Input(i: Tx1Input): boolean {
  return (
    typeof i === "object" &&
    i !== null &&
    PROVIDERS.includes(i.provider) &&
    typeof i.merchantPaymentRef === "string" &&
    MERCHANT_PAYMENT_REF.test(i.merchantPaymentRef) &&
    typeof i.providerPaymentId === "string" &&
    i.providerPaymentId.length > 0 &&
    i.providerPaymentId.length <= MAX_PROVIDER_PAYMENT_ID_LENGTH &&
    !/[^\x21-\x7e]/.test(i.providerPaymentId) &&
    typeof i.amount === "bigint" &&
    i.amount > BigInt(0)
  );
}

/** Raised from the constraint mapping when a concurrent Tx1 stored the same key first; becomes a NO_CHANGE refusal. */
class PaymentKeyConflict extends AppError {
  constructor() {
    super("INVALID_STATE_TRANSITION", "이미 사용된 결제입니다.");
  }
}

type Refused = Extract<Tx1Outcome, { kind: "refused" }>;
const NO_CHANGE: Tx1Disposition = { kind: "NO_CHANGE" };

function refused(reason: Tx1RefusalReason, ctx: Partial<Omit<Refused, "kind" | "reason">> = {}): Refused {
  return { kind: "refused", reason, disposition: ctx.disposition ?? NO_CHANGE, orderId: ctx.orderId ?? null, paymentId: ctx.paymentId ?? null, paymentStatus: ctx.paymentStatus ?? null, orderStatus: ctx.orderStatus ?? null };
}

async function tx1Body(tx: SqlExecutor, input: Tx1Input): Promise<Tx1Outcome> {
  const [found] = await tx<{ id: string; order_id: string }>(`SELECT "id", "order_id" FROM "payments" WHERE "merchant_payment_ref" = $1`, [input.merchantPaymentRef]);
  if (!found) return refused("PAYMENT_NOT_FOUND");

  const locked = await lockOrderForPayment(tx, found.order_id);
  if (!locked) return refused("INCONSISTENT_STATE", { paymentId: found.id }); // impossible under payments_order_total_fk
  const order = locked.snapshot;
  const payments = await lockOrderPayments(tx, order.id);
  const payment = payments.find((p) => p.id === found.id);
  const ctx = { orderId: order.id, paymentId: found.id, orderStatus: order.status, paymentStatus: payment?.status ?? null };
  if (!payment) return refused("INCONSISTENT_STATE", ctx);
  if (payment.provider !== input.provider) return refused("PROVIDER_MISMATCH", ctx);

  const items = await tx<{ id: string; session_seat_id: string }>(`SELECT "id", "session_seat_id" FROM "order_items" WHERE "order_id" = $1::uuid ORDER BY "id"`, [order.id]);
  const seats = items.length > 0 ? await lockSeatsSorted(tx, items.map((i) => i.session_seat_id)) : [];
  const holds = await readOrderHolds(tx, order.id);
  const instant = await readDecisionInstant(tx, order.id, "hold_expires_at");

  const plan = planTx1(
    order,
    payment,
    payments,
    holds,
    { merchantPaymentRef: input.merchantPaymentRef, providerPaymentId: input.providerPaymentId, amount: input.amount },
    planningInstant(instant.at, order.holdExpiresAt, instant.due),
  );
  if (!plan.ok) return refused(plan.reason, { ...ctx, disposition: plan.disposition });

  // Every order item has exactly its own hold, and every planned hold is one of those (planTx1 only sees the holds).
  const holdByItem = new Map(holds.map((h) => [h.orderItemId, h]));
  if (items.length === 0 || holds.length !== items.length || items.some((i) => holdByItem.get(i.id)?.sessionSeatId !== i.session_seat_id))
    return refused("HOLDS_NOT_ACTIVE", ctx);
  // A live hold must sit on an AVAILABLE, unsold seat of the order's session (INV-9). Anything else is not ours to fix.
  const seatById = new Map(seats.map((s) => [s.id, s]));
  if (items.some((i) => {
    const s = seatById.get(i.session_seat_id);
    return !s || s.showSessionId !== locked.showSessionId || s.status !== "AVAILABLE" || s.soldOrderItemId !== null;
  }))
    return refused("INCONSISTENT_STATE", ctx);

  // Key ownership: the key must not already belong to another attempt (any order). The unique index
  // payments_provider_payment_id_uq is the final guard for a concurrent Tx1 (mapped to the same refusal).
  const [other] = await tx<{ id: string }>(
    `SELECT "id" FROM "payments" WHERE "provider" = $1 AND "provider_payment_id" = $2 AND "id" <> $3::uuid LIMIT 1`,
    [payment.provider, input.providerPaymentId, payment.id],
  );
  if (other) return refused("PAYMENT_KEY_CONFLICT", ctx);

  // Writes, in lock order. Each UPDATE re-checks its own precondition at the decision instant; a miss means the rows
  // changed under our locks, which cannot happen — throw so the whole transaction rolls back.
  const [o] = await tx<{ confirm_protected_until: Date }>(
    `UPDATE "orders" SET "status" = 'PAYMENT_CONFIRMING', "confirm_protected_until" = $2::timestamptz + $3::int * interval '1 millisecond', "updated_at" = now()
      WHERE "id" = $1::uuid AND "status" = 'PENDING' AND "hold_expires_at" > $2::timestamptz
      RETURNING "confirm_protected_until"`,
    [order.id, instant.sql, CONFIRM_PROTECTION_MS],
  );
  if (!o) throw new Error("tx1: order precondition lost under lock");
  const p = await tx<{ id: string }>(
    `UPDATE "payments" SET "status" = 'CONFIRMING', "provider_payment_id" = $2, "confirm_started_at" = $3::timestamptz, "updated_at" = now()
      WHERE "id" = $1::uuid AND "status" = 'READY' AND ("provider_payment_id" IS NULL OR "provider_payment_id" = $2) RETURNING "id"`,
    [payment.id, input.providerPaymentId, instant.sql],
  );
  if (p.length !== 1) throw new Error("tx1: payment precondition lost under lock");
  const h = await tx<{ id: string }>(
    `UPDATE "seat_holds" SET "status" = 'CONFIRMING', "updated_at" = now() WHERE "order_id" = $1::uuid AND "status" = 'ACTIVE' RETURNING "id"`,
    [order.id],
  );
  const planned = new Set(plan.holds.map((x) => x.id));
  if (h.length !== planned.size || h.some((x) => !planned.has(x.id))) throw new Error("tx1: hold set changed under lock");
  await tx(`INSERT INTO "payment_status_logs" ("payment_id", "from_status", "to_status", "source", "note") VALUES ($1::uuid, 'READY', 'CONFIRMING', 'RETURN', 'tx1 confirm start')`, [payment.id]);
  await tx(`INSERT INTO "order_status_logs" ("order_id", "from_status", "to_status", "source", "note") VALUES ($1::uuid, 'PENDING', 'PAYMENT_CONFIRMING', 'RETURN', 'tx1 confirm start')`, [order.id]);

  return {
    kind: "confirming",
    orderId: order.id,
    paymentId: payment.id,
    merchantPaymentRef: payment.merchantPaymentRef,
    providerPaymentId: input.providerPaymentId,
    amount: payment.requestedAmount,
    decidedAt: instant.at,
    confirmProtectedUntil: o.confirm_protected_until,
  };
}

/**
 * Tx1. Returns `confirming` only after COMMIT; only then may the caller call the provider. Safe to call repeatedly and
 * concurrently: callers serialise on the quota / order / payment locks, the second one finds the attempt no longer READY
 * and gets PAYMENT_NOT_READY (NO_CHANGE). An expired hold is ended by Step 5 expireOrder in a separate transaction.
 */
export async function enterConfirm(deps: BookingTxDeps, input: Tx1Input): Promise<Tx1Outcome> {
  if (!validTx1Input(input)) return refused("INVALID_INPUT");
  let outcome: Tx1Outcome;
  try {
    outcome = await runBookingTx(deps, {
      name: "payment.tx1",
      fn: (tx) => tx1Body(tx, input),
      constraints: { unique: { payments_provider_payment_id_uq: () => new PaymentKeyConflict() } },
    });
  } catch (e) {
    if (e instanceof PaymentKeyConflict) return refused("PAYMENT_KEY_CONFLICT"); // rolled back: nothing written
    throw e;
  }
  if (outcome.kind === "refused" && outcome.disposition.kind === "EXPIRE_ORDER" && outcome.orderId)
    return { ...outcome, expiry: await expireOrder(deps, outcome.orderId, "SYSTEM") };
  return outcome;
}
