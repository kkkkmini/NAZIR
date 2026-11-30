import { validateSettlementSnapshot, SETTLEMENT_SNAPSHOT_FIELDS } from "./settlement-snapshot";
import { isOrderNumber } from "../booking/order-number";

export type Cell = string | number;
export interface OrderPatch {
  orderNumber: string;
  version: bigint;
  fields: Readonly<Record<string, Cell>>;
}
const statuses = ["PENDING","PAYMENT_CONFIRMING","PAYMENT_UNKNOWN","REVIEW_REQUIRED","UNFULFILLED","PAID","CANCELED","EXPIRED","REFUNDED"];
const cases = ["AMOUNT_MISMATCH","DISALLOWED_METHOD","UNFULFILLABLE_APPROVAL","EXCESS_PAYMENT","APPROVAL_EVIDENCE_INCOMPLETE","MERCHANT_ID_MISMATCH"];
const paths = ["NORMAL_REVIEW","PENDING_REVIEW","PAID_EXTRA","CLOSED_ORDER","ADDITIONAL_EXCESS","REVIEW_IN_FLIGHT"];
export class InvalidOutboxEvent extends Error {
  constructor() { super("INVALID_OUTBOX_EVENT"); }
}
function invalid(): never { throw new InvalidOutboxEvent(); }
function integer(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return invalid();
  return value;
}
function choice(value: unknown, allowed: readonly string[]): string {
  if (typeof value !== "string" || !allowed.includes(value)) return invalid();
  return value;
}
function timestamp(value: unknown): string {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) return invalid();
  const canonical = new Date(value).toISOString();
  if (canonical !== value) return invalid();
  return canonical;
}
/** Explicit allowlist: never forward arbitrary payload keys or raw error details. */
export function projectOrderEvent(type: string, version: bigint, payload: unknown): OrderPatch {
  if (version < BigInt(1) || !payload || typeof payload !== "object" || Array.isArray(payload)) return invalid();
  // Step 5 always starts the history at ORDER_CREATED/version 1.
  if ((type === "ORDER_CREATED") !== (version === BigInt(1))) return invalid();
  const p = payload as Record<string, unknown>;
  if (!isOrderNumber(p.orderNumber)) return invalid();
  let fields: Record<string, Cell>;
  switch (type) {
    case "ORDER_CREATED":
      if (typeof p.showSessionId !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(p.showSessionId)) return invalid();
      fields = { status: choice(p.status, ["PENDING"]), showSessionId: p.showSessionId, seatCount: integer(p.seatCount), totalAmount: integer(p.totalAmount), holdExpiresAt: timestamp(p.holdExpiresAt) };
      break;
    case "ORDER_CANCELED":
    case "ORDER_EXPIRED":
      fields = { status: choice(p.status, [type === "ORDER_CANCELED" ? "CANCELED" : "EXPIRED"]), releasedSeats: integer(p.releasedSeats) };
      break;
    case "ORDER_PAID":
      fields = { status: choice(p.status, ["PAID"]), seatCount: integer(p.seatCount), totalAmount: integer(p.totalAmount), paidAt: timestamp(p.paidAt) };
      break;
    case "ORDER_REVIEW_REQUIRED":
      if (!Array.isArray(p.caseTypes)) return invalid();
      fields = { status: choice(p.status, ["REVIEW_REQUIRED"]), caseTypes: p.caseTypes.map(c => choice(c, cases)).join(",") };
      break;
    case "ORDER_PAYMENT_EXCESS":
      fields = { status: choice(p.status, statuses), excessAmount: integer(p.excessAmount), excessPath: choice(p.path, paths) };
      break;
    case "REFUND_COMPLETED":
    case "REVIEW_SEATS_RELEASED": {
      try {
        const s = validateSettlementSnapshot(p);
        if (type === "REVIEW_SEATS_RELEASED" && s.status !== "UNFULFILLED") return invalid();
        if (type === "REFUND_COMPLETED" && s.latestRefundCompletedAt === null) return invalid();
        fields = {status:s.status, ...Object.fromEntries(SETTLEMENT_SNAPSHOT_FIELDS.map(k=>[k,s[k]])), latestRefundCompletedAt:s.latestRefundCompletedAt??""};
      } catch { return invalid(); }
      break;
    }
    default: return invalid();
  }
  return { orderNumber: p.orderNumber, version, fields };
}
