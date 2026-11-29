/**
 * Unit tests for the shared payment writes (Step 6 unit 3c): ticket number format, outbox event contract and payloads,
 * review case severity handling — without a database (the real PostgreSQL behaviour is in the Tx2 DB tests).
 */
import { describe, expect, it } from "vitest";
import {
  PAYMENT_ORDER_EVENTS,
  TICKET_NUMBER,
  appendOrderEvent,
  newTicketNumber,
  openPaymentReviewCase,
  orderPaidPayload,
  orderPaymentExcessPayload,
  orderReviewRequiredPayload,
} from "../../../src/server/payments/records";

describe("ticket number NZR-<UUIDv4> (user decision 2026-11-28)", () => {
  it("is exactly 40 characters, a v4 UUID, lowercase, and unique per call", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 2000; i++) {
      const n = newTicketNumber();
      expect(n).toHaveLength(40);
      expect(n).toMatch(TICKET_NUMBER);
      seen.add(n);
    }
    expect(seen.size).toBe(2000);
  });
  it("the format check rejects other shapes", () => {
    for (const bad of ["NZR-" + "0".repeat(36), "nzr-3f1c2b9e-1d2a-4c3b-8a9b-0c1d2e3f4a5b", "NZR-3F1C2B9E-1D2A-4C3B-8A9B-0C1D2E3F4A5B", "NZR-3f1c2b9e-1d2a-1c3b-8a9b-0c1d2e3f4a5b", "T-123"])
      expect(TICKET_NUMBER.test(bad)).toBe(false);
  });
});

describe("outbox contract", () => {
  it("event types follow the Step 5 ORDER_* naming", () => {
    expect(PAYMENT_ORDER_EVENTS).toEqual(["ORDER_PAID", "ORDER_REVIEW_REQUIRED", "ORDER_PAYMENT_EXCESS"]);
  });

  it("payloads are minimal snapshots with no personal data, keys or PG ids", () => {
    const paid = orderPaidPayload({ orderNumber: "NZ-202611-000001", seatCount: 2, totalAmount: BigInt(210000), paidAt: new Date("2026-11-28T10:00:00Z") });
    expect(paid).toEqual({ orderNumber: "NZ-202611-000001", status: "PAID", seatCount: 2, totalAmount: 210000, paidAt: "2026-11-28T10:00:00.000Z" });
    expect(orderReviewRequiredPayload({ orderNumber: "NZ-1", caseTypes: ["EXCESS_PAYMENT", "APPROVAL_EVIDENCE_INCOMPLETE"] })).toEqual({
      orderNumber: "NZ-1",
      status: "REVIEW_REQUIRED",
      caseTypes: ["EXCESS_PAYMENT", "APPROVAL_EVIDENCE_INCOMPLETE"],
    });
    expect(orderPaymentExcessPayload({ orderNumber: "NZ-1", status: "PAID", excessAmount: BigInt(5), path: "PAID_EXTRA" })).toEqual({ orderNumber: "NZ-1", status: "PAID", excessAmount: 5, path: "PAID_EXTRA" });
    const keys = [paid, orderReviewRequiredPayload({ orderNumber: "x", caseTypes: [] }), orderPaymentExcessPayload({ orderNumber: "x", status: "PAID", excessAmount: BigInt(1), path: "p" })].flatMap((p) => Object.keys(p));
    for (const k of keys) expect(k).not.toMatch(/name|phone|email|key|token|pgTransaction|providerPayment/i);
  });

  it("appendOrderEvent writes aggregate ORDER with the next version and refuses unknown types", async () => {
    const calls: { sql: string; params: unknown[] }[] = [];
    const tx = async <T,>(sql: string, params: unknown[]) => {
      calls.push({ sql, params });
      return [{ v: "3" }] as T[];
    };
    expect(await appendOrderEvent(tx, "o1", "ORDER_PAID", orderPaidPayload({ orderNumber: "n", seatCount: 1, totalAmount: BigInt(1), paidAt: new Date(0) }))).toBe(3);
    expect(calls[0].sql).toMatch(/'ORDER'/);
    expect(calls[0].sql).toMatch(/COALESCE\(max\("aggregate_version"\), 0\) \+ 1/);
    expect(calls[0].params[1]).toBe("ORDER_PAID");
    await expect(appendOrderEvent(tx, "o1", "ORDER_SOMETHING" as "ORDER_PAID", orderPaidPayload({ orderNumber: "n", seatCount: 1, totalAmount: BigInt(1), paidAt: new Date(0) }))).rejects.toThrow();
  });
});

describe("review case severity", () => {
  it("D5 (2026-11-29): DISALLOWED_METHOD (incl. M3) and AMOUNT_MISMATCH are written CRITICAL / OPEN / payment:<id> — no type is skipped any more", async () => {
    const calls: unknown[][] = [];
    const tx = async <T,>(_sql: string, params: unknown[]) => {
      calls.push(params);
      return [{ id: "rc2" }] as T[];
    };
    for (const type of ["DISALLOWED_METHOD", "AMOUNT_MISMATCH"] as const)
      expect(await openPaymentReviewCase(tx, { type, orderId: "o", paymentId: "p3", detail: {} })).toEqual({ type, id: "rc2", created: true });
    expect(calls.map((c) => [c[0], c[1], c[4]])).toEqual([
      ["DISALLOWED_METHOD", "CRITICAL", "payment:p3"],
      ["AMOUNT_MISMATCH", "CRITICAL", "payment:p3"],
    ]);
  });
  it("decided types are written CRITICAL / OPEN / payment:<id>", async () => {
    const calls: unknown[][] = [];
    const tx = async <T,>(_sql: string, params: unknown[]) => {
      calls.push(params);
      return [{ id: "rc1" }] as T[];
    };
    for (const type of ["EXCESS_PAYMENT", "APPROVAL_EVIDENCE_INCOMPLETE", "UNFULFILLABLE_APPROVAL"] as const)
      expect(await openPaymentReviewCase(tx, { type, orderId: "o", paymentId: "p9", detail: {} })).toEqual({ type, id: "rc1", created: true });
    expect(calls.map((c) => [c[0], c[1], c[4]])).toEqual([
      ["EXCESS_PAYMENT", "CRITICAL", "payment:p9"],
      ["APPROVAL_EVIDENCE_INCOMPLETE", "CRITICAL", "payment:p9"],
      ["UNFULFILLABLE_APPROVAL", "CRITICAL", "payment:p9"],
    ]);
  });
});
