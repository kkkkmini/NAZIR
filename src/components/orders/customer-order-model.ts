import type { OrderListItem } from "@/server/orders/order-list-types";
export const FILTERS = ["all","confirmed","active","refund","past"] as const;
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
export function orderSeatSummary(order: OrderListItem): Item[] {
  if(order.status==="PAID"&&order.paymentMode==="MANUAL_TRANSFER") return order.items.filter(i=>i.ticketStatus==="ISSUED"||i.ticketStatus==="USED");
  return order.items;
}
export function ticketHref(orderId:string):string {return `/orders/${encodeURIComponent(orderId)}/tickets`;}
