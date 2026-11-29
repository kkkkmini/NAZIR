/**
 * Shared lock + snapshot steps of the payment transactions Tx1 / Tx3 (Step 6 unit 3a, DATABASE §11.6, §13.2).
 *
 * Every function here runs INSIDE `runBookingTx` (READ COMMITTED) and follows the global lock order (A-020):
 *   1. purchase_quotas (subject, session) FOR UPDATE   — Step 5 `ensureAndLockQuota` (the row always exists: orders_quota_fk)
 *   2. orders                              FOR UPDATE   — same statement shape as Step 5 order-lifecycle `lockOrder`
 *   3. payments of the order               FOR UPDATE, ORDER BY id — same as Step 5 `lockPayments`
 *   5. session_seats                       FOR UPDATE, id ascending — Step 5 `lockSeatsSorted` (Tx1 only)
 *   6. seat_holds                          locked by the UPDATE that changes them (Tx1 only)
 * The order's (subject, session) is read once without a lock first, exactly as Step 5 does: both are immutable for an
 * order. Every decision is taken from rows read AFTER the locks (A-029 "lock, then decide").
 *
 * Decision time (A-023): the DB clock read ONCE after all locks are held (`clock_timestamp()`), and the same value is
 * passed to the guarded UPDATEs. `now()` (transaction start) is not used for the decision because a transaction can wait
 * on a lock for up to lock_timeout: a Tx1 queued behind another writer must not enter CONFIRMING with a start time that
 * was before hold_expires_at when the moment it actually decides is after it.
 *
 * Nothing here calls a provider or the network.
 */
import { ensureAndLockQuota } from "../booking/locks";
import type { SqlExecutor } from "../db/sql";
import type { HoldSnapshot, HoldStatus, OrderSnapshot, OrderStatus, PaymentRole, PaymentSnapshot, PaymentStatus } from "./state-machine";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface LockedOrder {
  snapshot: OrderSnapshot;
  orderNumber: string;
  identitySubjectId: string;
  showSessionId: string;
}

export interface LockedPayment extends PaymentSnapshot {
  provider: string;
  /** A-030 / A-058: the allow-list snapshot taken at payment start (raw JSON; read with policy-snapshot.ts). */
  methodPolicySnapshot: unknown;
}

/** Steps 0–2. Returns null when the order does not exist (nothing locked). */
export async function lockOrderForPayment(tx: SqlExecutor, orderId: string): Promise<LockedOrder | null> {
  const [ref] = await tx<{ identity_subject_id: string; show_session_id: string }>(
    `SELECT "identity_subject_id", "show_session_id" FROM "orders" WHERE "id" = $1::uuid`,
    [orderId],
  );
  if (!ref) return null;
  const quota = await ensureAndLockQuota(tx, ref.identity_subject_id, ref.show_session_id);
  if (!quota) throw new Error("payment tx: order without its show session"); // impossible under orders_quota_fk
  const [o] = await tx<{
    id: string;
    status: string;
    total_amount: bigint | number | string;
    hold_expires_at: Date;
    confirm_protected_until: Date | null;
    confirmed_payment_id: string | null;
    order_number: string;
  }>(
    `SELECT "id", "status", "total_amount", "hold_expires_at", "confirm_protected_until", "confirmed_payment_id", "order_number"
       FROM "orders" WHERE "id" = $1::uuid FOR UPDATE`,
    [orderId],
  );
  if (!o) return null;
  return {
    identitySubjectId: ref.identity_subject_id,
    showSessionId: ref.show_session_id,
    orderNumber: o.order_number,
    snapshot: {
      id: o.id,
      status: o.status as OrderStatus,
      totalAmount: BigInt(o.total_amount),
      holdExpiresAt: o.hold_expires_at,
      confirmProtectedUntil: o.confirm_protected_until ?? null,
      confirmedPaymentId: o.confirmed_payment_id ?? null,
    },
  };
}

/** Step 3: every payment of the order, locked in id order. */
export async function lockOrderPayments(tx: SqlExecutor, orderId: string): Promise<LockedPayment[]> {
  const rows = await tx<{
    id: string;
    provider: string;
    status: string;
    role: string | null;
    merchant_payment_ref: string;
    provider_payment_id: string | null;
    requested_amount: bigint | number | string;
    requested_method_type: string;
    method_policy_snapshot: unknown;
  }>(
    `SELECT "id", "provider", "status", "role", "merchant_payment_ref", "provider_payment_id", "requested_amount", "requested_method_type", "method_policy_snapshot"
       FROM "payments" WHERE "order_id" = $1::uuid ORDER BY "id" FOR UPDATE`,
    [orderId],
  );
  return rows.map((r) => ({
    id: r.id,
    provider: r.provider,
    status: r.status as PaymentStatus,
    role: (r.role as PaymentRole | null) ?? null,
    merchantPaymentRef: r.merchant_payment_ref,
    providerPaymentId: r.provider_payment_id ?? null,
    requestedAmount: BigInt(r.requested_amount),
    requestedMethodType: r.requested_method_type as "CARD" | "EASY_PAY",
    methodPolicySnapshot: r.method_policy_snapshot ?? null,
  }));
}

/** Holds of the order (read, not locked: they are only changed by transactions that hold the order lock). */
export async function readOrderHolds(tx: SqlExecutor, orderId: string): Promise<HoldSnapshot[]> {
  const rows = await tx<{ id: string; order_item_id: string; session_seat_id: string; status: string }>(
    `SELECT "id", "order_item_id", "session_seat_id", "status" FROM "seat_holds" WHERE "order_id" = $1::uuid ORDER BY "id"`,
    [orderId],
  );
  return rows.map((r) => ({ id: r.id, orderItemId: r.order_item_id, sessionSeatId: r.session_seat_id, status: r.status as HoldStatus }));
}

export interface DecisionInstant {
  /** The DB clock value, as returned by the driver (millisecond precision). */
  at: Date;
  /** The same instant as PostgreSQL text (microsecond precision) — pass this to SQL, never `at`. */
  sql: string;
  /** `boundary <= instant`, evaluated by PostgreSQL at full precision (false when the boundary is NULL). */
  due: boolean;
}

/**
 * Reads the decision instant once, after all locks, and compares it with an order column in the same statement.
 * `column` is a fixed identifier chosen by the caller, never input.
 */
export async function readDecisionInstant(tx: SqlExecutor, orderId: string, column: "hold_expires_at" | "confirm_protected_until"): Promise<DecisionInstant> {
  const [r] = await tx<{ at: Date; sql: string; due: boolean | null }>(
    `SELECT c."t" AS "at", c."t"::text AS "sql", (o."${column}" <= c."t") AS "due"
       FROM (SELECT clock_timestamp() AS "t") c, "orders" o WHERE o."id" = $1::uuid`,
    [orderId],
  );
  if (!r) throw new Error("payment tx: order vanished under lock");
  return { at: r.at, sql: r.sql, due: r.due === true };
}

/**
 * The instant handed to the pure planners so that their millisecond comparison can never disagree with PostgreSQL's
 * microsecond one (`due`): when the DB says due, the planner sees a time ≥ the boundary; when it says not due, a time
 * strictly before it. Exported for the unit tests.
 */
export function planningInstant(dbNow: Date, boundary: Date | null, due: boolean): Date {
  if (boundary === null) return dbNow;
  if (due) return new Date(Math.max(dbNow.getTime(), boundary.getTime()));
  return new Date(Math.min(dbNow.getTime(), boundary.getTime() - 1));
}
