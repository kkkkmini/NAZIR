/** F04 isolated v2 contract. Caller holds the order lock and invokes this after ledger mutation, in the same transaction.
 * No live writer/legacy event wiring: migration and full producer coverage must precede activation.
 */
import type { SqlExecutor } from "../db/sql";
import { isOrderNumber } from "../booking/order-number";

export const SETTLEMENT_SNAPSHOT_FIELDS = [
  "originalSeatCount", "refundedSeatCount", "validTicketCount", "originalAmount",
  "primaryApproved", "primaryRefunded", "primaryRemaining", "excessApproved", "excessRefunded",
] as const;
export type SettlementSnapshotField = typeof SETTLEMENT_SNAPSHOT_FIELDS[number];
export type SettlementSnapshot = Record<SettlementSnapshotField, number> & {
  schemaVersion: 2;
  orderNumber: string;
  status: string;
  latestRefundCompletedAt: string | null;
};
const allowedStatuses = ["PENDING","PAYMENT_CONFIRMING","PAYMENT_UNKNOWN","REVIEW_REQUIRED","UNFULFILLED","PAID","CANCELED","EXPIRED","REFUNDED"];
function invalid(): never { throw new Error("INVALID_SETTLEMENT_SNAPSHOT"); }
function safeInteger(v: unknown): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0) return invalid();
  return v;
}
function dbInteger(v: unknown): number {
  if (typeof v === "bigint" || (typeof v === "string" && /^\d+$/.test(v))) return safeInteger(Number(v));
  return safeInteger(v);
}
export function validateSettlementSnapshot(raw: unknown): SettlementSnapshot {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return invalid();
  const p = raw as Record<string,unknown>;
  if (p.schemaVersion !== 2 || !isOrderNumber(p.orderNumber) || typeof p.status !== "string" || !allowedStatuses.includes(p.status)) return invalid();
  const values = Object.fromEntries(SETTLEMENT_SNAPSHOT_FIELDS.map(k=>[k,safeInteger(p[k])])) as Record<SettlementSnapshotField,number>;
  if (values.refundedSeatCount + values.validTicketCount > values.originalSeatCount ||
      values.primaryRefunded > values.primaryApproved || values.primaryRemaining !== values.primaryApproved-values.primaryRefunded ||
      values.excessRefunded > values.excessApproved) return invalid();
  const t = p.latestRefundCompletedAt;
  if (t !== null && (typeof t !== "string" || !Number.isFinite(Date.parse(t)) || new Date(t).toISOString() !== t)) return invalid();
  return {schemaVersion:2,orderNumber:p.orderNumber,status:p.status,...values,latestRefundCompletedAt:t};
}
/** Absolute event-time snapshot from authoritative records; no personal fields or provider identifiers. */
export async function readSettlementSnapshot(tx: SqlExecutor, orderId: string): Promise<SettlementSnapshot> {
  const [r] = await tx<Record<string,unknown>>(`SELECT o.order_number AS "orderNumber",o.status,
    o.total_amount::text AS "originalAmount",
    (SELECT count(*)::text FROM order_items i WHERE i.order_id=o.id) AS "originalSeatCount",
    (SELECT count(*)::text FROM refund_items ri JOIN refunds r ON r.id=ri.refund_id WHERE r.order_id=o.id AND r.refund_type='SEAT' AND r.status='COMPLETED') AS "refundedSeatCount",
    (SELECT count(*)::text FROM tickets t JOIN order_items i ON i.id=t.order_item_id WHERE i.order_id=o.id AND t.status IN ('ISSUED','USED')) AS "validTicketCount",
    (SELECT coalesce(sum(approved_amount),0)::text FROM payments p WHERE p.order_id=o.id AND p.status='SUCCEEDED' AND p.role='PRIMARY') AS "primaryApproved",
    (SELECT coalesce(sum(refunded_amount),0)::text FROM payments p WHERE p.order_id=o.id AND p.status='SUCCEEDED' AND p.role='PRIMARY') AS "primaryRefunded",
    (SELECT coalesce(sum(approved_amount),0)::text FROM payments p WHERE p.order_id=o.id AND p.status='SUCCEEDED' AND p.role='EXCESS') AS "excessApproved",
    (SELECT coalesce(sum(refunded_amount),0)::text FROM payments p WHERE p.order_id=o.id AND p.status='SUCCEEDED' AND p.role='EXCESS') AS "excessRefunded",
    (SELECT max(completed_at) FROM refunds r WHERE r.order_id=o.id AND r.status='COMPLETED') AS "latestRefundCompletedAt"
    FROM orders o WHERE o.id=$1::uuid`,[orderId]);
  if (!r) return invalid();
  const values = Object.fromEntries(SETTLEMENT_SNAPSHOT_FIELDS.filter(k=>k!=="primaryRemaining").map(k=>[k,dbInteger(r[k])])) as Omit<Record<SettlementSnapshotField,number>,"primaryRemaining">;
  const t=r.latestRefundCompletedAt;
  return validateSettlementSnapshot({schemaVersion:2,orderNumber:r.orderNumber,status:r.status,...values,
    primaryRemaining:values.primaryApproved-values.primaryRefunded,
    latestRefundCompletedAt:t instanceof Date?t.toISOString():t});
}
