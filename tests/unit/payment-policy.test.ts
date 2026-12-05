import { describe, expect, it } from "vitest";
import { phase1Enabled } from "@/components/order/payment-policy";
import { mapTossPaymentMethod } from "@/components/order/toss-method";

describe("Phase 1 payment method policy (2026-12-05)", () => {
  const server = [{ id: "CARD" }, { id: "TOSSPAY" }, { id: "NAVERPAY" }, { id: "KAKAOPAY" }];
  it("shows only Phase 1 targets the server enables, in policy order; NAVERPAY never shown", () => {
    expect(phase1Enabled(server).map((m) => m.id)).toEqual(["TOSSPAY", "KAKAOPAY", "CARD"]);
    expect(phase1Enabled([{ id: "NAVERPAY" }])).toEqual([]);
  });
  it("window choices outside the shown list are refused before any payment attempt", () => {
    const ids = phase1Enabled(server).map((m) => m.id);
    const allowed = { ids, cardCompanies: ["SHINHAN"] };
    expect(mapTossPaymentMethod({ method: "CARD", card: { easyPay: "NAVERPAY" } }, allowed)).toEqual({ ok: false, reason: "NOT_ALLOWED" });
    expect(mapTossPaymentMethod({ method: "CARD", card: { easyPay: "PAYCO" } }, allowed).ok).toBe(false);
    expect(mapTossPaymentMethod({ method: "TRANSFER" }, allowed).ok).toBe(false); // 퀵계좌이체(TRANSFER): Phase 1 목표지만 서버 계약(F) 전이라 아직 거절
    expect(mapTossPaymentMethod({ method: "VIRTUAL_ACCOUNT" }, allowed).ok).toBe(false);
    expect(mapTossPaymentMethod({ method: "CARD", card: { easyPay: "TOSSPAY" } }, allowed)).toEqual({ ok: true, body: { methodType: "EASY_PAY", easyPayProvider: "TOSSPAY" } });
    expect(mapTossPaymentMethod({ method: "CARD", card: { cardCompany: "SHINHAN" } }, allowed)).toEqual({ ok: true, body: { methodType: "CARD" } });
  });
});
