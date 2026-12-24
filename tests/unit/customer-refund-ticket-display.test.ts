import { expect, it } from "vitest";
import { displayTickets, orderSeatSummary, refundLabel } from "../../src/components/orders/customer-order-model";
import type { OrderListItem } from "../../src/server/orders/order-list-types";

it("keeps canceled seats out of tickets through partial and full payout", () => {
  const order = {
    paymentMode: "MANUAL_TRANSFER", status: "PAID",
    items: ["A01","A02","A03"].map(label => ({
      label, seatId: label, ticketNumber: label, ticketStatus: "ISSUED", price: 40000,
    })),
  } as OrderListItem;
  const [first, second, last] = order.items;
  Object.assign(first, { ticketStatus: "VOID", refundStatus: "REQUESTED" });
  expect(refundLabel(order)).toBe("예매 확정 · 1매 환불 대기 중");
  expect(displayTickets(order.items)).toEqual([second, last]);
  first.refundStatus = "COMPLETED";
  Object.assign(second, { ticketStatus: "VOID", refundStatus: "VERIFYING" });
  expect(refundLabel(order)).toBe("예매 확정 · 1매 환불 대기 중 · 1매 환불 완료");
  expect(orderSeatSummary(order)).toEqual([last]);
  for (const item of order.items) Object.assign(item, { ticketStatus: "VOID", refundStatus: "COMPLETED" });
  order.status = "REFUNDED";
  expect(refundLabel(order)).toBe("환불 완료");
  expect(orderSeatSummary(order)).toEqual([]);
  expect(displayTickets(order.items)).toEqual([]);
});
