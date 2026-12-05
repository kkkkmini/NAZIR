import { describe, expect, it } from "vitest";
import { confirmationView, parsePage, maskedCustomer, type OrderView } from "@/server/booking/order-read";
import { encryptPii } from "@/server/lib/crypto/pii";
import { parseKeyring } from "@/server/lib/secrets";
import { randomBytes } from "node:crypto";
import { handleOrderRead } from "@/server/booking/order-read-route";

const order: OrderView = {
  orderId: "o", orderNumber: "N", status: "PAID", totalAmount: 100, currency: "KRW",
  holdExpiresAt: "", serverNow: "", createdAt: "", paidAt: "", showId: "s", showTitle: "Show",
  sessionId: "ss", startsAt: "", venueName: "Venue",
  items: [
    { sessionSeatId: "a", seatLabel: "A", seatKey: "seat-a-01", price: 50, ticketNumber: "T1", ticketStatus: "ISSUED" },
    { sessionSeatId: "b", seatLabel: "B", seatKey: "seat-a-02", price: 50, ticketNumber: "T2", ticketStatus: "VOID" },
  ],
};
describe("order read pagination", () => {
  it("defaults to first page", () => expect(parsePage("https://example.test/orders")).toBe(1));
  it("accepts explicit page", () => expect(parsePage("https://example.test/orders?page=2")).toBe(2));
  it.each(["0", "-1", "1.2", "01", "1e2", "10001", "NaN", ""])("rejects %s", p =>
    expect(() => parsePage("https://example.test/orders?page=" + p)).toThrow());
  it("rejects duplicate page", () => expect(() => parsePage("https://example.test/orders?page=1&page=2")).toThrow());
});
describe("confirmation", () => {
  it.each(["PENDING", "PAYMENT_CONFIRMING", "PAYMENT_UNKNOWN", "REVIEW_REQUIRED", "UNFULFILLED", "CANCELED", "EXPIRED", "REFUNDED"])(
    "does not issue confirmation for %s", status => expect(confirmationView({ ...order, status }).confirmation).toBeNull(),
  );
  it("excludes refunded tickets", () => expect(confirmationView(order).confirmation?.items.map(i => i.ticketNumber)).toEqual(["T1"]));
  it("distinguishes the original total from retained ticket prices", () => {
    expect(confirmationView(order).confirmation).toMatchObject({ totalAmount: 100, validTicketAmount: 50 });
  });
  it("keeps used tickets as used", () => expect(confirmationView({ ...order, items: [{ ...order.items[0], ticketStatus: "USED" }] }).confirmation?.items[0].ticketStatus).toBe("USED"));
  it("fails closed on missing ticket", () => expect(() => confirmationView({ ...order, items: [{ ...order.items[0], ticketNumber: null }] })).toThrow());
  it("fails closed on unknown status", () => expect(() => confirmationView({ ...order, items: [order.items[0], { ...order.items[1], ticketStatus: null }] })).toThrow());
  it("fails closed on no valid tickets", () => expect(() => confirmationView({ ...order, items: [order.items[1]] })).toThrow());
  it("fails closed on inconsistent amount", () => expect(() => confirmationView({ ...order, totalAmount: 10 })).toThrow());
});
describe("order read HTTP preconditions", () => {
  const unavailable = () => { throw new Error("must not resolve deps"); };
  it("requires a binding and never caches errors", async () => {
    const r = await handleOrderRead(new Request("https://example.test/orders"), unavailable, "list");
    expect(r.status).toBe(401);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect((await r.json()).error.code).toBe("BROWSER_BINDING_REQUIRED");
  });
  it("rejects an invalid order id before DB work", async () => {
    const r = await handleOrderRead(new Request("https://example.test/orders/no"), unavailable, "detail", "no");
    expect(r.status).toBe(400);
    expect((await r.json()).error.code).toBe("VALIDATION_FAILED");
  });
  it("rejects an invalid page before DB work", async () => {
    const r = await handleOrderRead(new Request("https://example.test/orders?page=0", {
      headers: { cookie: "__Host-nz_bind=" + "a".repeat(43) },
    }), unavailable, "list");
    expect(r.status).toBe(400);
    expect((await r.json()).error.code).toBe("VALIDATION_FAILED");
  });
});

describe("masked confirmation customer", () => {
  const keys = parseKeyring({ P_KEYS: "v1:" + randomBytes(32).toString("base64url"), P_KEY_CURRENT: "v1" }, "P", [])!;
  const name = encryptPii(keys, "orders.customer_name", "홍길동");
  const phone = encryptPii(keys, "orders.customer_phone", "01012345678");
  it("returns only masked name and four phone digits", () => expect(maskedCustomer(() => keys, name, phone)).toEqual({ nameMasked: "홍*동", phoneLast4: "5678" }));
  it("does not expose erased values", () => expect(maskedCustomer(() => keys, null, phone)).toBeNull());
  it("does not expose invalid ciphertext", () => expect(maskedCustomer(() => keys, "raw name", phone)).toBeNull());
  it("returns null when key unavailable", () => expect(maskedCustomer(() => { throw new Error("missing"); }, name, phone)).toBeNull());
});
