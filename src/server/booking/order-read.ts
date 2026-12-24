/** Audience projections: one SQL statement per result, so status and tickets share a snapshot. */
import type { SqlExecutor } from "../db/sql";
import { AppError } from "../lib/errors";
import { requireOrderListSession, requireOrderReadAccess, type ReadCredentials, type ReadPurpose } from "./order-read-access";
import { decryptPii } from "../lib/crypto/pii";
import type { Keyring } from "../lib/secrets";
import { maskName } from "../identity/session";
import { MIN_HOLD_REMAINING_FOR_START_MS } from "../payments/start-payment";
import { runBookingTx, type BookingTxDeps } from "./tx";

export interface OrderItemView {
  sessionSeatId: string;
  seatLabel: string;
  /** 배치도 좌석 키(seats.svg_seat_id). 좌석 위치일 뿐 개인정보가 아니다. */
  seatKey: string;
  price: number;
  ticketNumber: string | null;
  ticketStatus: string | null;
  refundStatus?: string | null;
}
export interface OrderView {
  orderId: string;
  orderNumber: string;
  status: string;
  /** Original order amount, not the net amount after refunds. */
  totalAmount: number;
  currency: string;
  holdExpiresAt: string;
  paymentMode?: "MANUAL_TRANSFER";
  depositDueAt?: string;
  depositReportedAt?: string|null;
  transferPhase?: "DEPOSIT_OPEN"|"REPORT_ONLY"|"RELEASE_DUE"|"REPORTED"|"CLOSED";
  serverNow: string;
  createdAt: string;
  paidAt: string | null;
  showId: string;
  showTitle: string;
  sessionId: string;
  startsAt: string;
  venueName: string;
  items: OrderItemView[];
}
type LatestPayment = { paymentId: string; status: string } | null;
type PaidSummary = { methodLabel: string; paidAt: string } | null;
type MaskedCustomer = { nameMasked: string; phoneLast4: string; name?: string; phone?: string } | null;
interface Row {
  body: OrderView;
  can_cancel: boolean;
  can_pay: boolean;
  latest_payment: LatestPayment;
  paid_summary: PaidSummary;
  encrypted_name?: string | null;
  encrypted_phone?: string | null;
}
export type PiiKeys = () => Keyring;
export function maskedCustomer(keys: PiiKeys | undefined, name: string | null | undefined, phone: string | null | undefined): MaskedCustomer {
  if (!keys || !name || !phone) return null;
  try {
    const ring = keys();
    const rawName = decryptPii(ring, "orders.customer_name", name);
    const rawPhone = decryptPii(ring, "orders.customer_phone", phone);
    if (!/^\d{4,}$/.test(rawPhone)) return null;
    return { nameMasked: maskName(rawName), phoneLast4: rawPhone.slice(-4) };
  } catch {
    // Erasure, key rotation or invalid ciphertext must never expose raw values.
    return null;
  }
}

function enrich(row: Row, purpose: ReadPurpose) {
  const order = validateMoney(row.body);
  return {
    ...order,
    show: { title: order.showTitle },
    session: { id: order.sessionId, startsAt: order.startsAt },
    canPay: purpose === "BOOKING" && row.can_pay,
    canCancel: purpose === "BOOKING" && row.can_cancel,
    latestPayment: row.latest_payment,
    payment: row.paid_summary,
    message: null,
    viewer: { purpose },
  };
}

// No plaintext PII, payment credentials, QR hashes or admin notes in any projection.
const projection = (detail: boolean) => `SELECT jsonb_build_object(
  'orderId', o.id, 'orderNumber', o.order_number, 'status', o.status,
  'totalAmount', o.total_amount, 'currency', o.currency, 'holdExpiresAt', o.hold_expires_at,
  'serverNow', statement_timestamp(), 'createdAt', o.created_at, 'paidAt', o.paid_at,
  'showId', sh.id, 'showTitle', sh.title, 'sessionId', ss.id, 'startsAt', ss.starts_at, 'venueName', v.name,
  'items', COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'sessionSeatId', oi.session_seat_id,
    'seatLabel', concat_ws(' ', s.section_name, CASE WHEN s.row_label IS NOT NULL THEN s.row_label || '열' END, s.seat_number || '번'),
    'seatKey', s.svg_seat_id,
    'price', oi.price, 'ticketNumber', t.ticket_number, 'ticketStatus', t.status)
    || CASE WHEN t.status='VOID' AND o.payment_mode='MANUAL_TRANSFER' THEN
      jsonb_build_object('refundStatus', (
        SELECT r.status FROM refund_items ri JOIN refunds r ON r.id=ri.refund_id
        WHERE ri.order_item_id=oi.id AND r.order_id=oi.order_id
          AND r.status IN ('REQUESTED','VERIFYING','COMPLETED')
        ORDER BY (r.status='COMPLETED') ASC, r.id LIMIT 1
      )) ELSE '{}'::jsonb END ORDER BY oi.session_seat_id)
    FROM order_items oi JOIN session_seats seat ON seat.id = oi.session_seat_id
    JOIN seats s ON s.id = seat.seat_id LEFT JOIN tickets t ON t.order_item_id = oi.id
    WHERE oi.order_id = o.id), '[]'::jsonb)) || CASE WHEN o.payment_mode='MANUAL_TRANSFER' THEN jsonb_build_object('paymentMode','MANUAL_TRANSFER','depositDueAt',o.deposit_due_at,'depositReportedAt',o.deposit_reported_at,'transferPhase',CASE WHEN o.status<>'PENDING' THEN 'CLOSED' WHEN o.deposit_reported_at IS NOT NULL THEN 'REPORTED' WHEN statement_timestamp()<o.deposit_due_at THEN 'DEPOSIT_OPEN' WHEN statement_timestamp()<o.hold_expires_at THEN 'REPORT_ONLY' ELSE 'RELEASE_DUE' END) ELSE '{}'::jsonb END AS body,
  (o.payment_mode='PG' AND o.status = 'PENDING' AND o.hold_expires_at > statement_timestamp()
    AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.order_id = o.id AND p.status IN ('CONFIRMING','UNKNOWN','SUCCEEDED'))
    AND NOT EXISTS (SELECT 1 FROM seat_holds h WHERE h.order_id = o.id AND h.status = 'CONFIRMING')) AS can_cancel,
  (o.payment_mode='PG' AND o.status = 'PENDING'
    AND o.hold_expires_at >= statement_timestamp() + ${MIN_HOLD_REMAINING_FOR_START_MS} * interval '1 millisecond'
    AND sh.status = 'PUBLISHED' AND ss.sales_status = 'ON_SALE' AND ss.starts_at > statement_timestamp()
    AND (sh.sales_opens_at IS NULL OR sh.sales_opens_at <= statement_timestamp())
    AND (sh.sales_closes_at IS NULL OR sh.sales_closes_at > statement_timestamp())
    AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.order_id = o.id AND p.status IN ('CONFIRMING','UNKNOWN','SUCCEEDED'))
    AND EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id)
    AND NOT EXISTS (SELECT 1 FROM order_items oi LEFT JOIN seat_holds h ON h.order_item_id = oi.id
      JOIN session_seats sst ON sst.id = oi.session_seat_id
      WHERE oi.order_id = o.id AND (h.status IS DISTINCT FROM 'ACTIVE' OR sst.status <> 'AVAILABLE'))) AS can_pay,
  (SELECT jsonb_build_object('paymentId', p.id, 'status', p.status) FROM payments p
    WHERE p.order_id = o.id ORDER BY p.created_at DESC, p.id DESC LIMIT 1) AS latest_payment,
  CASE WHEN o.status = 'PAID' THEN (SELECT jsonb_build_object(
    'methodLabel', CASE WHEN p.method_type='BANK_TRANSFER' THEN '계좌이체' WHEN p.method_type = 'CARD' THEN '신용·체크카드'
      WHEN p.easy_pay_provider = 'TOSSPAY' THEN '토스페이'
      WHEN p.easy_pay_provider = 'NAVERPAY' THEN '네이버페이'
      ELSE '간편결제' END, 'paidAt', o.paid_at)
    FROM payments p WHERE p.id = o.confirmed_payment_id AND p.order_id = o.id AND p.status = 'SUCCEEDED' AND p.role = 'PRIMARY') END AS paid_summary
  ${detail ? ", CASE WHEN o.status = 'PAID' AND o.customer_pii_erased_at IS NULL THEN o.customer_name END AS encrypted_name, CASE WHEN o.status = 'PAID' AND o.customer_pii_erased_at IS NULL THEN o.customer_phone END AS encrypted_phone" : ""}
  FROM orders o JOIN show_sessions ss ON ss.id = o.show_session_id
  JOIN shows sh ON sh.id = ss.show_id JOIN venues v ON v.id = ss.venue_id`;

export const PAGE_SIZE = 50;
function validatePage(page: number): number {
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000) {
    throw new AppError("VALIDATION_FAILED", "페이지 번호가 올바르지 않습니다.");
  }
  return page;
}
export function parsePage(url: string): number {
  const values = new URL(url).searchParams.getAll("page");
  if (!values.length) return 1;
  if (values.length !== 1 || !/^[1-9][0-9]*$/.test(values[0])) {
    throw new AppError("VALIDATION_FAILED", "페이지 번호가 올바르지 않습니다.");
  }
  return validatePage(Number(values[0]));
}
function validateMoney(order: OrderView): OrderView {
  if (!Number.isSafeInteger(order.totalAmount) || order.totalAmount < 0 ||
      order.items.some(i => !Number.isSafeInteger(i.price) || i.price < 0)) {
    throw new AppError("INTERNAL_ERROR", "일시적인 오류가 발생했습니다.");
  }
  return order;
}

export async function listOrders(deps: BookingTxDeps, c: ReadCredentials, page: number) {
  validatePage(page);
  return runBookingTx(deps, {
    name: "order.read.list",
    fn: async tx => {
      const session = await requireOrderListSession(tx, c);
      const rows = await tx<Row>(projection(false) + " WHERE o.identity_subject_id = $1::uuid ORDER BY o.created_at DESC, o.id DESC LIMIT $2::int OFFSET $3::int",
        [session.subject, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE]);
      const [clock] = rows.length ? [] : await tx<{ now: Date }>("SELECT statement_timestamp() AS now", []);
      const orders = rows.slice(0, PAGE_SIZE).map(r => enrich(r, session.purpose));
      return { orders, page, hasMore: rows.length > PAGE_SIZE,
        serverNow: orders[0]?.serverNow ?? clock?.now.toISOString(),
        viewer: { purpose: session.purpose } };
    },
  });
}
async function readOne(tx: SqlExecutor, c: ReadCredentials, id: string, keys?: PiiKeys, includeOwnerPhone = false) {
  const purpose = await requireOrderReadAccess(tx, c, id);
  const [row] = await tx<Row>(projection(true) + " WHERE o.id = $1::uuid", [id]);
  if (!row) throw new AppError("NOT_FOUND", "주문을 찾을 수 없습니다.");
  const customer = maskedCustomer(keys, row.encrypted_name, row.encrypted_phone);
  // 본인 이름 전체: 유효한 본인인증 세션(BOOKING·LOOKUP)으로 자기 주문을 볼 때만. 제한된 주문 접근(ORDER_ACCESS)은 마스킹 유지.
  if (customer && keys && row.encrypted_name && (purpose === "BOOKING" || purpose === "LOOKUP")) {
    try {
      customer.name = decryptPii(keys(), "orders.customer_name", row.encrypted_name);
    } catch {}
  }
  // Full phone is opt-in for the authenticated owner detail page only; API and order-access projections remain masked.
  if (includeOwnerPhone && customer && keys && row.encrypted_phone && (purpose === "BOOKING" || purpose === "LOOKUP")) {
    try {
      const phone = decryptPii(keys(), "orders.customer_phone", row.encrypted_phone);
      if (/^\d{4,}$/.test(phone)) customer.phone = phone;
    } catch { /* Preserve the masked fallback. */ }
  }
  return { ...enrich(row, purpose), customer };
}
export function getOrder(deps: BookingTxDeps, c: ReadCredentials, id: string, keys?: PiiKeys, includeOwnerPhone = false) {
  return runBookingTx(deps, { name: "order.read.detail", fn: tx => readOne(tx, c, id, keys, includeOwnerPhone) });
}
export function confirmationView<T extends OrderView>(order: T) {
  if (order.status !== "PAID") return { orderId: order.orderId, status: order.status, confirmation: null };
  const items = order.items.filter(i => i.ticketStatus === "ISSUED" || i.ticketStatus === "USED");
  if (!items.length || items.some(i => !i.ticketNumber) ||
      order.items.some(i => !["ISSUED", "USED", "VOID"].includes(i.ticketStatus ?? ""))) {
    throw new AppError("INTERNAL_ERROR", "일시적인 오류가 발생했습니다.");
  }
  // Original totalAmount is unchanged. This is the sum of retained ticket prices, NOT a refund ledger.
  const validTicketAmount = items.reduce((sum, item) => sum + item.price, 0);
  if (!Number.isSafeInteger(validTicketAmount) || validTicketAmount < 0 || validTicketAmount > order.totalAmount) {
    throw new AppError("INTERNAL_ERROR", "일시적인 오류가 발생했습니다.");
  }
  return { orderId: order.orderId, status: order.status, confirmation: { ...order, items, validTicketAmount } };
}
export function getConfirmation(deps: BookingTxDeps, c: ReadCredentials, id: string, keys?: PiiKeys) {
  return runBookingTx(deps, { name: "order.read.confirmation", fn: async tx => confirmationView(await readOne(tx, c, id, keys)) });
}
