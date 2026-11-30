import { describe, expect, it } from "vitest";
import { projectOrderEvent } from "../../../src/server/outbox/projection";
import { MockMirrorAdapter } from "../../../src/server/outbox/adapter";

const orderNumber = "NZ-202611-000001";
const created = { orderNumber, status: "PENDING", showSessionId: "12345678-1234-1234-1234-123456789012", seatCount: 2, totalAmount: 40000, holdExpiresAt: "2026-11-29T00:07:00.000Z", phone: "private" };
describe("order mirror", () => {
  it("preserves event-time fields and excludes arbitrary PII", async () => {
    const adapter = new MockMirrorAdapter();
    const first = projectOrderEvent("ORDER_CREATED", BigInt(1), created);
    const second = projectOrderEvent("ORDER_CANCELED", BigInt(2), {orderNumber,status:"CANCELED",releasedSeats:2});
    expect(await adapter.apply(first)).toBe("APPLIED");
    expect(await adapter.apply(second)).toBe("APPLIED");
    expect(await adapter.apply(second)).toBe("DUPLICATE");
    expect(await adapter.apply(first)).toBe("SUPERSEDED");
    expect(adapter.read(orderNumber)?.fields).toMatchObject({status:"CANCELED",totalAmount:40000,seatCount:2});
    expect(adapter.read(orderNumber)?.fields).not.toHaveProperty("phone");
  });
  it("rejects a missing predecessor", async () => {
    const adapter = new MockMirrorAdapter();
    await expect(adapter.apply(projectOrderEvent("ORDER_EXPIRED", BigInt(2), {orderNumber,status:"EXPIRED",releasedSeats:2}))).rejects.toThrow("MIRROR_VERSION_GAP");
    expect(adapter.read(orderNumber)).toBeUndefined();
  });
  it("rejects invalid event data without echoing it", () => {
    expect(() => projectOrderEvent("ORDER_CREATED", BigInt(1), {...created,totalAmount:-1})).toThrow("INVALID_OUTBOX_EVENT");
    expect(() => projectOrderEvent("ORDER_PAID", BigInt(2), {...created,status:"PAID",paidAt:"private"})).toThrow("INVALID_OUTBOX_EVENT");
    expect(() => projectOrderEvent("UNKNOWN", BigInt(1), created)).toThrow("INVALID_OUTBOX_EVENT");
  });
  it("rejects a conflicting replay at the same version", async () => {
    const adapter = new MockMirrorAdapter();
    await adapter.apply(projectOrderEvent("ORDER_CREATED", BigInt(1), created));
    await expect(adapter.apply(projectOrderEvent("ORDER_CREATED", BigInt(1), {...created,totalAmount:50000}))).rejects.toThrow("MIRROR_VERSION_CONFLICT");
    expect(adapter.read(orderNumber)?.fields.totalAmount).toBe(40000);
  });
  it("concurrent identical applications only apply once", async () => {
    const adapter = new MockMirrorAdapter();
    const p = projectOrderEvent("ORDER_CREATED", BigInt(1), created);
    const results = await Promise.all(Array.from({length:10}, () => adapter.apply(p)));
    expect(results.filter(r => r === "APPLIED")).toHaveLength(1);
    expect(results.filter(r => r === "DUPLICATE")).toHaveLength(9);
  });
  it("requires a creation event at version 1", () => {
    expect(() => projectOrderEvent("ORDER_CREATED", BigInt(2), created)).toThrow("INVALID_OUTBOX_EVENT");
    expect(() => projectOrderEvent("ORDER_EXPIRED", BigInt(1), {orderNumber,status:"EXPIRED",releasedSeats:2})).toThrow("INVALID_OUTBOX_EVENT");
  });
  it("projects payment snapshots", () => {
    expect(projectOrderEvent("ORDER_PAID", BigInt(2), {orderNumber,status:"PAID",seatCount:2,totalAmount:40000,paidAt:"2026-11-29T00:01:00.000Z"}).fields.status).toBe("PAID");
    expect(projectOrderEvent("ORDER_REVIEW_REQUIRED", BigInt(2), {orderNumber,status:"REVIEW_REQUIRED",caseTypes:["AMOUNT_MISMATCH"]}).fields.caseTypes).toBe("AMOUNT_MISMATCH");
    expect(projectOrderEvent("ORDER_PAYMENT_EXCESS", BigInt(3), {orderNumber,status:"PAID",excessAmount:40000,path:"PAID_EXTRA"}).fields.excessPath).toBe("PAID_EXTRA");
  });
});
