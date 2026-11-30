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

describe("recovery decisions (provisional Q-003)", async () => {
  const { planRecoveryAction, backoffMs, CONFIRM_RESEND_WINDOW_MS, RECOVERY_LEASE_MS } = await import("@/server/payments/recovery");
  const { TOSS_CONFIRM_TIMEOUT_MS, TOSS_LOOKUP_TIMEOUT_MS } = await import("@/server/payments/providers/toss");
  const rep = (state: "READY" | "AUTH_ONLY" | "ABORTED" | "EXPIRED" | "CANCELED" | "PARTIAL_CANCELED" | "WAITING_FOR_DEPOSIT") => ({ kind: "REPORTED" as const, state, providerPaymentId: "pk", merchantPaymentRef: null });
  it("resend only for an authenticated-unapproved PG state (READY / IN_PROGRESS) inside the window; NOT_FOUND waits; never on unknown or ended PG states", () => {
    const inW = 60_000;
    expect(planRecoveryAction(rep("AUTH_ONLY"), inW)).toBe("RESEND_CONFIRM");
    expect(planRecoveryAction(rep("READY"), inW)).toBe("RESEND_CONFIRM");
    expect(planRecoveryAction({ kind: "NOT_FOUND" }, inW)).toBe("WAIT"); // not decided until SBX-06/03 (2026-11-30)
    for (const s of ["ABORTED", "EXPIRED", "CANCELED", "PARTIAL_CANCELED", "WAITING_FOR_DEPOSIT"] as const) expect(planRecoveryAction(rep(s), inW)).toBe("WAIT");
    expect(planRecoveryAction({ kind: "INDETERMINATE", reason: "timeout" }, inW)).toBe("WAIT");
    expect(planRecoveryAction({ kind: "UNREADABLE", reason: "x" }, inW)).toBe("WAIT");
    expect(planRecoveryAction(rep("AUTH_ONLY"), CONFIRM_RESEND_WINDOW_MS)).toBe("WAIT");
    expect(planRecoveryAction({ kind: "NOT_FOUND" }, Number.NaN)).toBe("WAIT");
  });
  it("Q-003 schedule 1·2·5·10·20·30 then 30 minutes; the lease outlasts the worst case of one item", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 50].map((n) => backoffMs(n) / 60_000)).toEqual([1, 2, 5, 10, 20, 30, 30, 30]);
    const worstItemMs = TOSS_LOOKUP_TIMEOUT_MS + TOSS_CONFIRM_TIMEOUT_MS + 3 * 20_000;
    expect(RECOVERY_LEASE_MS).toBeGreaterThan(worstItemMs * 2);
  });
});
