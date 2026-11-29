/** Return route helpers and status messages (no database — see tests/contract/schema/payment-return.test.ts). */
import { describe, expect, it } from "vitest";
import { assertConfirmInput } from "@/server/payments/providers/types";
import { confirmIdempotencyKey } from "@/server/payments/return-flow";
import { providerOfPath, returnLocation } from "@/server/payments/return-route";
import { paymentStatusMessage } from "@/server/payments/status";

const O = "https://nazir.example.invalid";
const ID = "0b9f6a3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b";

describe("return route", () => {
  it("path segment → provider; anything else is refused", () => {
    expect(providerOfPath("toss")).toBe("TOSS");
    expect(providerOfPath("mock")).toBe("MOCK");
    for (const s of ["TOSS", "Toss", "", "nice", "toss/../x"]) expect(providerOfPath(s)).toBeNull();
  });
  it("Location is always same-origin and built from server ids only", () => {
    expect(returnLocation(O, { kind: "order", orderId: ID, paymentId: ID, outcome: "PAID" })).toBe(`${O}/booking/orders/${ID}/result?paymentId=${ID}`);
    for (const reason of ["INVALID_INPUT", "PAYMENT_NOT_FOUND", "PROVIDER_MISMATCH", "BINDING_MISMATCH"] as const)
      expect(returnLocation(O, { kind: "invalid", reason })).toBe(`${O}/booking?paymentReturn=invalid`);
  });
  it("A-058 ②: one fixed confirm idempotency key per attempt, valid for every provider", () => {
    expect(confirmIdempotencyKey(ID)).toBe(confirmIdempotencyKey(ID));
    expect(confirmIdempotencyKey(ID)).not.toBe(confirmIdempotencyKey(ID.replace("0b", "0c")));
    expect(() => assertConfirmInput({ providerPaymentId: "pk_1", merchantPaymentRef: "nzp_abcdef", amount: BigInt(1), idempotencyKey: confirmIdempotencyKey(ID) })).not.toThrow();
  });
});

describe("payment status message", () => {
  it("in-flight / review orders tell the buyer not to pay again; no PG wording", () => {
    for (const s of ["PAYMENT_CONFIRMING", "PAYMENT_UNKNOWN", "REVIEW_REQUIRED", "UNFULFILLED"]) expect(paymentStatusMessage(s, "UNKNOWN")).toContain("다시 결제하지 마세요");
    expect(paymentStatusMessage("PAID", "SUCCEEDED")).toBe("결제가 완료되었습니다.");
    expect(paymentStatusMessage("PENDING", "FAILED")).toContain("승인되지 않았습니다");
    expect(paymentStatusMessage("SOMETHING", "X")).toBe("주문 상태를 확인하고 있습니다.");
  });
});
