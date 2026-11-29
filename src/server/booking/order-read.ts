/** Audience projections: one SQL statement per result, so status and tickets share a snapshot. */
import type { SqlExecutor } from "../db/sql";
import { AppError } from "../lib/errors";
import { requireOrderListSubject, requireOrderReadAccess, type ReadCredentials } from "./order-read-access";
import { runBookingTx, type BookingTxDeps } from "./tx";

export interface OrderItemView {
  sessionSeatId: string;
  seatLabel: string;
  price: number;
  ticketNumber: string | null;
  ticketStatus: string | null;
}
export interface OrderView {
  orderId: string;
  orderNumber: string;
  status: string;
  /** Original order amount, not the net amount after refunds. */
  totalAmount: number;
  currency: string;
  holdExpiresAt: string;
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
interface Row { body: OrderView }

// Explicit allowlist: never fetch PII, payment credentials, QR hashes or admin notes.
const projection = `SELECT jsonb_build_object(
  'orderId', o.id, 'orderNumber', o.order_number, 'status', o.status,
  'totalAmount', o.total_amount, 'currency', o.currency, 'holdExpiresAt', o.hold_expires_at,
  'serverNow', statement_timestamp(), 'createdAt', o.created_at, 'paidAt', o.paid_at,
  'showId', sh.id, 'showTitle', sh.title, 'sessionId', ss.id, 'startsAt', ss.starts_at, 'venueName', v.name,
  'items', COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'sessionSeatId', oi.session_seat_id,
    'seatLabel', concat_ws(' ', s.section_name, CASE WHEN s.row_label IS NOT NULL THEN s.row_label || '열' END, s.seat_number || '번'),
    'price', oi.price, 'ticketNumber', t.ticket_number, 'ticketStatus', t.status) ORDER BY oi.session_seat_id)
    FROM order_items oi JOIN session_seats seat ON seat.id = oi.session_seat_id
    JOIN seats s ON s.id = seat.seat_id LEFT JOIN tickets t ON t.order_item_id = oi.id
    WHERE oi.order_id = o.id), '[]'::jsonb)) AS body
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
      const subject = await requireOrderListSubject(tx, c);
      const rows = await tx<Row>(projection + " WHERE o.identity_subject_id = $1::uuid ORDER BY o.created_at DESC, o.id DESC LIMIT $2::int OFFSET $3::int",
        [subject, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE]);
      return { orders: rows.slice(0, PAGE_SIZE).map(r => validateMoney(r.body)), page, hasMore: rows.length > PAGE_SIZE };
    },
  });
}
async function readOne(tx: SqlExecutor, c: ReadCredentials, id: string): Promise<OrderView> {
  await requireOrderReadAccess(tx, c, id);
  const [row] = await tx<Row>(projection + " WHERE o.id = $1::uuid", [id]);
  if (!row) throw new AppError("NOT_FOUND", "주문을 찾을 수 없습니다.");
  return validateMoney(row.body);
}
export function getOrder(deps: BookingTxDeps, c: ReadCredentials, id: string) {
  return runBookingTx(deps, { name: "order.read.detail", fn: tx => readOne(tx, c, id) });
}
export function confirmationView(order: OrderView) {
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
export function getConfirmation(deps: BookingTxDeps, c: ReadCredentials, id: string) {
  return runBookingTx(deps, { name: "order.read.confirmation", fn: async tx => confirmationView(await readOne(tx, c, id)) });
}
