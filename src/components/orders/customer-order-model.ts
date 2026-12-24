import type { OrderListItem } from "@/server/orders/order-list-types";
export const FILTERS = ["all","confirmed","active","refund","past","history"] as const;
export type CustomerOrderFilter = typeof FILTERS[number];
export function parseOrderFilter(value: unknown): CustomerOrderFilter {
  return FILTERS.find(f=>f===value) ?? "all";
}
type Item = OrderListItem["items"][number];
export function allOrderTicketsVoid(items: readonly Item[]): boolean {
  return items.length > 0 && items.every(item => item.ticketStatus === "VOID");
}
export function displayTickets(items: readonly Item[]): Item[] {
  return items.filter(i=>Boolean(i.ticketNumber)&&(i.ticketStatus==="ISSUED"||i.ticketStatus==="USED"));
}
export function firstTicketIndex(items: readonly Item[]): number {
  return Math.max(0,items.findIndex(i=>i.ticketStatus==="ISSUED"));
}
export function customerOrderGroups(order: OrderListItem, now: number): CustomerOrderFilter[] {
  const groups: CustomerOrderFilter[]=["all"];
  if(order.status==="PAID" && !allOrderTicketsVoid(order.items) && Date.parse(order.session.startsAt)>=now) groups.push("confirmed");
  if(["PENDING","PAYMENT_CONFIRMING","PAYMENT_UNKNOWN","REVIEW_REQUIRED","UNFULFILLED"].includes(order.status)) groups.push("active");
  if(["CANCELED","REFUNDED"].includes(order.status)||order.items.some(i=>i.ticketStatus==="VOID")) groups.push("refund");
  if(order.status==="EXPIRED"||(order.status==="PAID"&&Date.parse(order.session.startsAt)<now)) groups.push("past");
  return groups;
}
/** Visibility only; refund API still rechecks ownership, eligibility and deadline. */
export function canShowRefundAction(order: OrderListItem, now: number): boolean {
  return order.paymentMode === "MANUAL_TRANSFER" && order.status === "PAID" &&
    Date.parse(order.session.startsAt) > now && order.items.some(item => item.ticketStatus === "ISSUED");
}
export function orderSeatSummary(order: OrderListItem): Item[] {
  if(order.status==="REFUNDED" || order.status==="CANCELED") return [];
  if(order.status==="PAID"&&order.paymentMode==="MANUAL_TRANSFER") return order.items.filter(i=>i.ticketStatus==="ISSUED"||i.ticketStatus==="USED");
  return order.items;
}
export function ticketHref(orderId:string):string {return `/orders/${encodeURIComponent(orderId)}/tickets`;}

export type BookingTab = "confirmed" | "active" | "history";
/** Keep each order in one tab; a partial cancellation does not hide the remaining valid tickets. */
export function bookingTab(order: OrderListItem, now: number): BookingTab {
  const groups = customerOrderGroups(order, now);
  if (groups.includes("confirmed")) return "confirmed";
  if (groups.includes("active")) return "active";
  return "history";
}
export function selectBookingTab(filter: CustomerOrderFilter, items: OrderListItem[], now: number): BookingTab {
  if (filter === "confirmed" || filter === "active") return filter;
  if (filter !== "all") return "history";
  const groups = items.map(item => bookingTab(item, now));
  return groups.includes("confirmed") ? "confirmed" : groups.includes("active") ? "active" : "history";
}
/** Allow only local, known query values when returning from a detail or ticket. */
export type BookingReturn = { filter?: unknown; page?: unknown; from?: unknown };
export function bookingReturnParams(context: BookingReturn = {}): URLSearchParams {
  const params = new URLSearchParams();
  const filter = parseOrderFilter(context.filter);
  if (filter !== "all") params.set("filter", filter);
  if (typeof context.page === "string" && /^[1-9][0-9]{0,3}$/.test(context.page)) params.set("page", context.page);
  return params;
}
function withQuery(path: string, params: URLSearchParams): string {
  const query = params.toString();
  return query ? path + "?" + query : path;
}
export function bookingListHref(context: BookingReturn = {}, dev = false): string {
  const params = bookingReturnParams(context);
  if (dev) params.set("preview", "list");
  return withQuery("/orders", params);
}
export function bookingDetailHref(orderId: string, context: BookingReturn = {}): string {
  return withQuery("/orders/" + encodeURIComponent(orderId), bookingReturnParams(context));
}
export function bookingRefundPolicyHref(orderId: string, context: BookingReturn = {}): string {
  return withQuery("/orders/" + encodeURIComponent(orderId) + "/refund-policy", bookingReturnParams(context));
}
export function bookingRefundHref(orderId: string, context: BookingReturn = {}): string {
  return withQuery("/orders/" + encodeURIComponent(orderId) + "/refund", bookingReturnParams(context));
}
export function bookingTicketHref(orderId: string, context: BookingReturn = {}): string {
  const params = bookingReturnParams(context);
  if (context.from === "list") params.set("from", "list");
  return withQuery(ticketHref(orderId), params);
}
export function bookingTicketBackHref(orderId: string, context: BookingReturn = {}, dev = false): string {
  return context.from === "list" ? bookingListHref(context, dev) : bookingDetailHref(orderId, context);
}

/** The auditorium's labels may be localized; never invent a seat when parsing fails. */
export function mobileSeat(label: string) {
  const match = /^([A-J])\s*(?:열\s*)?(\d{1,2})\s*(?:번)?$/i.exec(label.trim());
  if (!match) return { row: "—", number: "—", code: label };
  const row = match[1].toUpperCase(), number = String(Number(match[2]));
  return { row, number, code: row + number.padStart(2, "0") };
}
/** Stable display reference, not an admission credential. Includes void seats in the original ordering. */
export function mobileTicketNumber(orderNumber: string, originalItems: readonly Item[], ticket: Item): string {
  const ids = [...new Set(originalItems.map(item => item.seatId))].sort();
  const index = ids.indexOf(ticket.seatId);
  return index >= 0 ? orderNumber + "-" + String(index + 1).padStart(2, "0") : (ticket.ticketNumber ?? orderNumber);
}

export function refundLabel(order: OrderListItem): string | null {
  if (order.status === "REFUNDED") return "환불 완료";
  if (order.paymentMode !== "MANUAL_TRANSFER" || order.status !== "PAID") return null;
  const canceled = order.items.filter(item => item.ticketStatus === "VOID");
  if (!canceled.length) return null;
  const pending = canceled.filter(i => i.refundStatus === "REQUESTED" || i.refundStatus === "VERIFYING").length;
  const completed = canceled.filter(i => i.refundStatus === "COMPLETED").length;
  const parts = [];
  if (pending) parts.push(pending + "매 환불 대기 중");
  if (completed) parts.push(completed + "매 환불 완료");
  if (!allOrderTicketsVoid(order.items)) return ["예매 확정", ...parts].join(" · ");
  if (pending === canceled.length) return "환불 대기 중";
  if (completed === canceled.length) return "환불 완료";
  return parts.join(" · ") || "예매 취소";
}
