import { describe,expect,it } from "vitest";
import { mobileSeat, mobileTicketNumber } from "@/components/orders/customer-order-model";
import {canShowRefundAction,customerOrderGroups,displayTickets,firstTicketIndex,orderSeatSummary,parseOrderFilter,ticketHref,bookingTab,selectBookingTab,bookingListHref,bookingDetailHref,bookingRefundPolicyHref,bookingRefundHref,bookingTicketHref,bookingTicketBackHref} from "@/components/orders/customer-order-model";
import type {OrderListItem} from "@/server/orders/order-list-types";
const items=[{seatId:"1",label:"E9",price:40000,ticketNumber:"T1",ticketStatus:"USED"},{seatId:"2",label:"E10",price:40000,ticketNumber:"T2",ticketStatus:"VOID"},{seatId:"3",label:"E11",price:40000,ticketNumber:"T3",ticketStatus:"ISSUED"},{seatId:"4",label:"E12",price:40000,ticketStatus:"ISSUED"}];
const order:OrderListItem={orderId:"demo",paymentMode:"MANUAL_TRANSFER",status:"PAID",show:{title:"나지르"},session:{id:"s",startsAt:"2027-02-12T07:00:00Z"},items,totalAmount:160000,holdExpiresAt:null,createdAt:"2026-12-11T00:00:00Z",canPay:false,canCancel:false};
describe("customer order and ticket presentation",()=>{
  it("filters canceled and missing-number tickets and opens the first unused issued ticket",()=>{const t=displayTickets(items);expect(t.map(i=>i.seatId)).toEqual(["1","3"]);expect(firstTicketIndex(t)).toBe(1);});
  it("keeps used history when all available tickets are used",()=>{expect(firstTicketIndex(displayTickets(items.slice(0,1)))).toBe(0);expect(displayTickets(items.slice(1,2))).toEqual([]);});
  it("excludes void seats from confirmed seat summary without deriving refund amount",()=>{expect(orderSeatSummary(order).map(i=>i.seatId)).toEqual(["1","3","4"]);expect(orderSeatSummary({...order,status:"PENDING"})).toEqual(items);});
  it("keeps partial cancellation in confirmed and cancellation filters",()=>{expect(customerOrderGroups(order,Date.parse("2027-01-01"))).toEqual(["all","confirmed","refund"]);expect(customerOrderGroups({...order,status:"REFUNDED"},0)).toEqual(["all","refund"]);});
  it("removes fully canceled tickets from confirmed orders while payout is pending",()=>{
    const canceled={...order,items:items.map(item=>({...item,ticketStatus:"VOID"}))};
    expect(customerOrderGroups(canceled,Date.parse("2027-01-01"))).toEqual(["all","refund"]);
  });
  it("keeps pending and expired separate and filters safely",()=>{expect(customerOrderGroups({...order,status:"PENDING",items:[]},0)).toEqual(["all","active"]);expect(customerOrderGroups({...order,status:"EXPIRED",items:[]},0)).toEqual(["all","past"]);expect(parseOrderFilter("unknown")).toBe("all");expect(ticketHref("a/b")).toBe("/orders/a%2Fb/tickets");});
});

describe("customer booking wallet navigation",()=>{
 const now=Date.parse("2027-01-01");
 it("keeps partial cancellations with valid upcoming tickets and full cancellation in history",()=>{
   expect(bookingTab(order,now)).toBe("confirmed");
   expect(bookingTab({...order,items:order.items.map(i=>({...i,ticketStatus:"VOID"}))},now)).toBe("history");
   expect(bookingTab({...order,status:"PENDING"},now)).toBe("active");
   expect(bookingTab({...order,status:"EXPIRED"},now)).toBe("history");
   expect(bookingTab(order,Date.parse("2027-03-01"))).toBe("history");
 });
 it("shows direct refund only for upcoming manual paid orders with unused tickets",()=>{
   expect(canShowRefundAction(order,now)).toBe(true);
   expect(canShowRefundAction(order,Date.parse(order.session.startsAt))).toBe(false);
   expect(canShowRefundAction({...order,status:"PENDING"},now)).toBe(false);
   expect(canShowRefundAction({...order,paymentMode:undefined},now)).toBe(false);
   expect(canShowRefundAction({...order,items:order.items.filter(i=>i.ticketStatus!=="ISSUED")},now)).toBe(false);
 });
 it("defaults to an existing tab and honors explicit selections",()=>{
   expect(selectBookingTab("all",[order],now)).toBe("confirmed");
   expect(selectBookingTab("all",[{...order,status:"PENDING"}],now)).toBe("active");
   expect(selectBookingTab("history",[order],now)).toBe("history");
 });
 it("restores list origin and filters without allowing arbitrary destinations",()=>{
   const ctx={filter:"active",page:"2",from:"list"};
   expect(bookingTicketHref("a/b",ctx)).toBe("/orders/a%2Fb/tickets?filter=active&page=2&from=list");
   expect(bookingTicketBackHref("a/b",ctx,true)).toBe("/orders?filter=active&page=2&preview=list");
   expect(bookingTicketBackHref("a/b",{filter:"history"})).toBe("/orders/a%2Fb?filter=history");
   expect(bookingListHref({filter:"https://evil.example",page:"-1"})).toBe("/orders");
   expect(bookingDetailHref("a/b",{filter:"confirmed",page:"2"})).toBe("/orders/a%2Fb?filter=confirmed&page=2");
   expect(bookingRefundPolicyHref("a/b",ctx)).toBe("/orders/a%2Fb/refund-policy?filter=active&page=2");
   expect(bookingRefundHref("a/b",{filter:"https://evil.example",page:"-1"})).toBe("/orders/a%2Fb/refund");
 });
});

describe("mobile ticket display", () => {
  it("normalizes Korean and compact seat labels", () => {
    expect(mobileSeat("C열 9번")).toEqual({row:"C",number:"9",code:"C09"});
    expect(mobileSeat("C10").code).toBe("C10");
    expect(mobileSeat("B 07").code).toBe("B07");
    expect(mobileSeat("unknown").code).toBe("unknown");
  });
  it("keeps display references stable on reorder and partial cancellation", () => {
    expect(mobileTicketNumber("NZ-1", items, items[2])).toBe("NZ-1-03");
    expect(mobileTicketNumber("NZ-1", [...items].reverse(), items[2])).toBe("NZ-1-03");
  });
});
