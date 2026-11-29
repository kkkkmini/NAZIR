/**
 * Unit tests for the Tx2 EXCESS settlement (Step 6 unit 3b) without a database: input validation, path selection
 * (only the approved paths are written; everything else is NOT_EXCESS_PATH / OUT_OF_SCOPE), the fail-closed decision
 * (no sale can come out of this module) and provider separation. Real PostgreSQL: payment-tx2-excess.test.ts.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { NormalizedApprovedPayment } from "../../../src/server/payments/providers/types";
import { decideApproval, type HoldSnapshot, type OrderSnapshot, type PaymentSnapshot, type ReviewPlan } from "../../../src/server/payments/state-machine";
import { excessPathOf, validExcessInput, type ExcessApprovalInput } from "../../../src/server/payments/tx2-excess";

const approved = (o: Partial<NormalizedApprovedPayment> = {}): NormalizedApprovedPayment => ({
  providerPaymentId: "pk_1",
  merchantPaymentRef: "nzp_ref_000001",
  merchantId: "mid",
  approvedAmount: BigInt(100000),
  currency: "KRW",
  approvedAt: new Date("2026-11-28T09:00:00Z"),
  pgTransactionId: "txn_1",
  methodType: "CARD",
  methodRaw: "카드",
  cardCompany: "SHINHAN",
  easyPayProvider: null,
  unmapped: [],
  ...o,
});
const input = (o: Partial<ExcessApprovalInput> = {}): ExcessApprovalInput => ({ provider: "MOCK", approved: approved(), source: "PG_REQUERY", ...o });
const order = (o: Partial<OrderSnapshot> = {}): OrderSnapshot => ({ id: "o1", status: "PENDING", totalAmount: BigInt(100000), holdExpiresAt: new Date("2026-11-28T10:00:00Z"), confirmProtectedUntil: null, confirmedPaymentId: null, ...o });
const payment = (o: Partial<PaymentSnapshot> = {}): PaymentSnapshot => ({ id: "p1", status: "FAILED", role: null, merchantPaymentRef: "nzp_ref_000001", providerPaymentId: "pk_1", requestedAmount: BigInt(100000), requestedMethodType: "CARD", ...o });
const holds = (status: HoldSnapshot["status"], n = 1): HoldSnapshot[] => Array.from({ length: n }, (_, k) => ({ id: `h${k}`, orderItemId: `i${k}`, sessionSeatId: `s${k}`, status }));
const FAIL_CLOSED = { allowList: { card: false, cardCompanies: [], easyPayProviders: [] }, expectedMerchantIds: [] };
/** No allowed method, the default approval's mId listed: excess branches only depend on the allowlist. */
const EXCESS_POLICY = { allowList: { card: false, cardCompanies: [], easyPayProviders: [] }, expectedMerchantIds: ["mid"] };

describe("validExcessInput", () => {
  it("accepts the documented shape and rejects malformed ones", () => {
    expect(validExcessInput(input())).toBe(true);
    for (const bad of [
      input({ provider: "PAYPAL" as "MOCK" }),
      input({ source: "ADMIN" as "WEBHOOK" }),
      input({ approved: approved({ merchantPaymentRef: "x" }) }),
      input({ approved: approved({ providerPaymentId: "" }) }),
      input({ approved: approved({ providerPaymentId: "a b" }) }),
      input({ approved: approved({ approvedAmount: BigInt(0) }) }),
      input({ approved: null as unknown as NormalizedApprovedPayment }),
    ])
      expect(validExcessInput(bad)).toBe(false);
  });
});

describe("excessPathOf — only the approved paths are written", () => {
  const plan = (o: OrderSnapshot, p: PaymentSnapshot, h: HoldSnapshot[]) => decideApproval(o, p, [p], h, [], approved({ providerPaymentId: p.providerPaymentId ?? "pk_1" }), EXCESS_POLICY) as ReviewPlan;
  it.each([
    ["FAILED, PENDING → A", order(), payment(), holds("ACTIVE"), "PENDING_REVIEW"],
    ["CANCELED, PENDING → A", order(), payment({ status: "CANCELED", providerPaymentId: null }), holds("ACTIVE"), "PENDING_REVIEW"],
    ["FAILED, PAID → B", order({ status: "PAID", confirmedPaymentId: "p0" }), payment(), holds("CONVERTED"), "PAID_EXTRA"],
    ["CANCELED, EXPIRED → C", order({ status: "EXPIRED" }), payment({ status: "CANCELED", providerPaymentId: null }), holds("EXPIRED"), "CLOSED_ORDER"],
    ["FAILED, CANCELED → C", order({ status: "CANCELED" }), payment(), holds("RELEASED"), "CLOSED_ORDER"],
    ["FAILED, REVIEW_REQUIRED → additional", order({ status: "REVIEW_REQUIRED" }), payment(), holds("ACTIVE"), "ADDITIONAL_EXCESS"],
    ["CANCELED, REVIEW_REQUIRED → additional", order({ status: "REVIEW_REQUIRED" }), payment({ status: "CANCELED", providerPaymentId: null }), holds("CONFIRMING"), "ADDITIONAL_EXCESS"],
    ["FAILED, PAYMENT_CONFIRMING (new attempt in flight) → additional", order({ status: "PAYMENT_CONFIRMING", confirmProtectedUntil: new Date() }), payment(), holds("CONFIRMING"), "ADDITIONAL_EXCESS"],
    ["FAILED, PAYMENT_UNKNOWN → additional", order({ status: "PAYMENT_UNKNOWN", confirmProtectedUntil: new Date() }), payment(), holds("CONFIRMING"), "ADDITIONAL_EXCESS"],
    ["FAILED, UNFULFILLED → additional", order({ status: "UNFULFILLED" }), payment(), holds("RELEASED"), "ADDITIONAL_EXCESS"],
    ["CANCELED, REFUNDED → additional", order({ status: "REFUNDED" }), payment({ status: "CANCELED", providerPaymentId: null }), holds("RELEASED"), "ADDITIONAL_EXCESS"],
    ["CONFIRMING payment, PAID order (inconsistent) → never the excess path", order({ status: "PAID", confirmedPaymentId: "p0" }), payment({ status: "CONFIRMING" }), holds("CONVERTED"), "NOT_EXCESS_PATH"],
    ["UNKNOWN payment of a REVIEW_REQUIRED order → REVIEW_IN_FLIGHT (Unit 3d)", order({ status: "REVIEW_REQUIRED" }), payment({ status: "UNKNOWN" }), holds("CONFIRMING"), "REVIEW_IN_FLIGHT"],
    ["CONFIRMING payment of a REVIEW_REQUIRED order → REVIEW_IN_FLIGHT (Unit 3d)", order({ status: "REVIEW_REQUIRED" }), payment({ status: "CONFIRMING" }), holds("CONFIRMING"), "REVIEW_IN_FLIGHT"],
    ["UNKNOWN payment of an EXPIRED order (inconsistent) → never the excess path", order({ status: "EXPIRED" }), payment({ status: "UNKNOWN" }), holds("EXPIRED"), "NOT_EXCESS_PATH"],
  ] as const)("%s", (_n, o, p, h, expected) => {
    const d = plan(o, p, h);
    expect(d.kind).toBe("REVIEW"); // excess branches never SELL
    expect(excessPathOf(d, o.status, p.status)).toBe(expected);
  });

  it("with the fail-closed policy a perfect approval of a waiting order is never a sale (H2: refused, nothing written)", () => {
    for (const st of ["PAYMENT_CONFIRMING", "PAYMENT_UNKNOWN"] as const) {
      const p = payment({ status: st === "PAYMENT_CONFIRMING" ? "CONFIRMING" : "UNKNOWN" });
      const d = decideApproval(order({ status: st, confirmProtectedUntil: new Date() }), p, [p], holds("CONFIRMING"), [{ id: "s0", status: "AVAILABLE", soldOrderItemId: null }], approved({ merchantId: "mid" }), FAIL_CLOSED);
      expect(d).toMatchObject({ kind: "REFUSE", reason: "MERCHANT_ID_UNVERIFIED", detail: "unconfigured" });
    }
  });
});

describe("provider separation (unit 3c: sale and shared records too)", () => {
  it.each(["tx2-sale.ts", "records.ts"])("%s imports no provider implementation and makes no network call", (file) => {
    const src = readFileSync(new URL(`../../../src/server/payments/${file}`, import.meta.url), "utf8");
    const imports = [...src.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
    expect(imports.filter((p) => /providers\/(mock|toss)/.test(p))).toEqual([]);
    expect(imports.every((p) => p.startsWith(".") || p === "node:crypto")).toBe(true);
    const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    expect(code).not.toMatch(/\bfetch\s*\(|\.confirm\s*\(|getPaymentByKey/);
  });
});

describe("provider separation", () => {
  it("the module imports no provider implementation and makes no network call", () => {
    const src = readFileSync(new URL("../../../src/server/payments/tx2-excess.ts", import.meta.url), "utf8");
    const imports = [...src.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
    expect(imports.filter((p) => /providers\/(mock|toss)/.test(p))).toEqual([]);
    expect(imports.every((p) => p.startsWith("."))).toBe(true);
    const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    expect(code).not.toMatch(/\bfetch\s*\(|\.confirm\s*\(|getPaymentByKey/);
    expect(code).not.toMatch(/INSERT INTO "tickets"|"session_seats"|"seat_holds" SET|outbox_events/);
  });
});
