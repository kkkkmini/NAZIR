/**
 * Shared writes of the payment transactions (Step 6 unit 3c): review cases, ORDER outbox events and ticket numbers.
 * Every function runs inside the caller's booking transaction, AFTER the order row is locked (§13.2 step 2), and never
 * calls a provider.
 *
 * Review case rows (DECISIONS A-056 common row rule, H3): status OPEN, dedupe_key `payment:<paymentId>`, order_id and
 * payment_id set, severity from REVIEW_CASE_SEVERITY — a type without a decided severity is NOT written (the caller
 * reports it as skipped). Duplicates of an open case are prevented by review_cases_open_dedupe_uq: an OPEN /
 * IN_PROGRESS case of the same type and payment is reused, a RESOLVED one does not block a new OPEN case.
 *
 * Outbox (user decision 2026-11-28): aggregate ORDER, the next aggregate_version of that order (read and written under
 * the order lock, exactly like Step 5's ORDER_CREATED / ORDER_EXPIRED / ORDER_CANCELED), status PENDING, payload = a
 * minimal snapshot at event time for the read-only Sheets mirror (no name / phone / e-mail / payment key / PG
 * transaction id — same content policy as the Step 5 events, which carry no personal data either).
 */
import { randomUUID } from "node:crypto";
import type { SqlExecutor } from "../db/sql";
import { REVIEW_CASE_SEVERITY, type ReviewCaseType } from "./state-machine";

// ───────────────────────────── review cases ─────────────────────────────

export interface ReviewCaseRef {
  type: ReviewCaseType;
  /** null when the type's severity is undecided and no row was written. */
  id: string | null;
  created: boolean;
  skipped?: "SEVERITY_UNDECIDED";
}

export async function openPaymentReviewCase(
  tx: SqlExecutor,
  c: { type: ReviewCaseType; orderId: string; paymentId: string; detail: Record<string, unknown> },
): Promise<ReviewCaseRef> {
  const severity = REVIEW_CASE_SEVERITY[c.type];
  if (severity === null) return { type: c.type, id: null, created: false, skipped: "SEVERITY_UNDECIDED" };
  const dedupe = `payment:${c.paymentId}`;
  const [created] = await tx<{ id: string }>(
    `INSERT INTO "review_cases" ("case_type", "severity", "status", "order_id", "payment_id", "dedupe_key", "detail")
     VALUES ($1, $2, 'OPEN', $3::uuid, $4::uuid, $5, $6::jsonb)
     ON CONFLICT ("case_type", "dedupe_key") WHERE "status" <> 'RESOLVED' DO NOTHING RETURNING "id"`,
    [c.type, severity, c.orderId, c.paymentId, dedupe, JSON.stringify(c.detail)],
  );
  if (created) return { type: c.type, id: created.id, created: true };
  const [open] = await tx<{ id: string }>(`SELECT "id" FROM "review_cases" WHERE "case_type" = $1 AND "dedupe_key" = $2 AND "status" <> 'RESOLVED'`, [c.type, dedupe]);
  if (!open) throw new Error("review case conflict without an open case");
  return { type: c.type, id: open.id, created: false };
}

// ───────────────────────────── outbox ─────────────────────────────

/** ORDER event types written by the payment domain (Step 5 writes ORDER_CREATED / ORDER_EXPIRED / ORDER_CANCELED). */
export const PAYMENT_ORDER_EVENTS = ["ORDER_PAID", "ORDER_REVIEW_REQUIRED", "ORDER_PAYMENT_EXCESS"] as const;
export type PaymentOrderEvent = (typeof PAYMENT_ORDER_EVENTS)[number];

export interface OrderPaidPayload {
  orderNumber: string;
  status: "PAID";
  seatCount: number;
  totalAmount: number;
  paidAt: string;
}
export interface OrderReviewRequiredPayload {
  orderNumber: string;
  status: "REVIEW_REQUIRED";
  /** Case types that explain the review (fixed vocabulary). */
  caseTypes: ReviewCaseType[];
}
export interface OrderPaymentExcessPayload {
  orderNumber: string;
  /** The order's status at event time (unchanged for PAID / closed / additional, REVIEW_REQUIRED for the PENDING path). */
  status: string;
  excessAmount: number;
  path: string;
}
export type PaymentOrderPayload = OrderPaidPayload | OrderReviewRequiredPayload | OrderPaymentExcessPayload;

export const orderPaidPayload = (p: { orderNumber: string; seatCount: number; totalAmount: bigint; paidAt: Date }): OrderPaidPayload => ({
  orderNumber: p.orderNumber,
  status: "PAID",
  seatCount: p.seatCount,
  totalAmount: Number(p.totalAmount),
  paidAt: p.paidAt.toISOString(),
});
export const orderReviewRequiredPayload = (p: { orderNumber: string; caseTypes: readonly ReviewCaseType[] }): OrderReviewRequiredPayload => ({
  orderNumber: p.orderNumber,
  status: "REVIEW_REQUIRED",
  caseTypes: [...p.caseTypes],
});
export const orderPaymentExcessPayload = (p: { orderNumber: string; status: string; excessAmount: bigint; path: string }): OrderPaymentExcessPayload => ({
  orderNumber: p.orderNumber,
  status: p.status,
  excessAmount: Number(p.excessAmount),
  path: p.path,
});

/** Appends one ORDER event with the next version. The caller MUST hold the order row lock. Returns the version. */
export async function appendOrderEvent(tx: SqlExecutor, orderId: string, type: PaymentOrderEvent, payload: PaymentOrderPayload): Promise<number> {
  if (!(PAYMENT_ORDER_EVENTS as readonly string[]).includes(type)) throw new Error("unknown payment order event");
  const [r] = await tx<{ v: bigint | number | string }>(
    `INSERT INTO "outbox_events" ("event_type", "aggregate_type", "aggregate_id", "aggregate_version", "payload", "status")
     SELECT $2, 'ORDER', $1::uuid, COALESCE(max("aggregate_version"), 0) + 1, $3::jsonb, 'PENDING'
       FROM "outbox_events" WHERE "aggregate_type" = 'ORDER' AND "aggregate_id" = $1::uuid
     RETURNING "aggregate_version" AS "v"`,
    [orderId, type, JSON.stringify(payload)],
  );
  return Number(r.v);
}

// ───────────────────────────── ticket number ─────────────────────────────

/** `NZR-<UUIDv4>` (user decision 2026-11-28): 40 characters = tickets.ticket_number varchar(40). Not a secret / QR token. */
export const TICKET_NUMBER = /^NZR-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function newTicketNumber(): string {
  const n = `NZR-${randomUUID()}`;
  if (!TICKET_NUMBER.test(n)) throw new Error("ticket number generator produced an unexpected format");
  return n;
}
