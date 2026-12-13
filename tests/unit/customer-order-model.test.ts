import { describe,expect,it } from "vitest";
import {customerOrderGroups,displayTickets,firstTicketIndex,orderSeatSummary,parseOrderFilter,ticketHref} from "@/components/orders/customer-order-model";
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
