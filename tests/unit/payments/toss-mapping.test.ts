/**
 * Toss pure mapping (Step 6 unit 1). Official contract opened 2026-11-27: Core API Payment object, error codes
 * (결제 승인 / 결제 조회), organisation codes. No network.
 */
import { describe, expect, it } from "vitest";
import { paymentApprovalMethodColumns } from "@/server/db/payment-method";
import {
  buildTossConfirmRequest,
  buildTossLookupRequest,
  interpretTossConfirmResponse,
  interpretTossLookupResponse,
  normalizeTossMethod,
  normalizeTossPayment,
  TOSS_CONFIRM_DECLINE_CODES,
} from "@/server/payments/providers/toss-mapping";
import { PaymentProviderInputError, type ConfirmPaymentInput } from "@/server/payments/providers/types";

const INPUT: ConfirmPaymentInput = {
  providerPaymentId: "tgen_20261127abcdefghijkl",
  merchantPaymentRef: "nzp_4fJq9wX2kLmN8pR3sT6vY1zA",
  amount: BigInt(110000),
  idempotencyKey: "nazir-confirm-6f1c2a9e-1b7d-4c3e-9a8f-2d5e7b0c4a11",
};

function donePayment(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: "2022-11-16",
    paymentKey: INPUT.providerPaymentId,
    type: "NORMAL",
    orderId: INPUT.merchantPaymentRef,
    orderName: "뮤지컬 외 1건",
    mId: "tosspayments",
    currency: "KRW",
    method: "카드",
    totalAmount: 110000,
    balanceAmount: 110000,
    status: "DONE",
    requestedAt: "2026-11-27T21:00:00+09:00",
    approvedAt: "2026-11-27T21:00:05+09:00",
    lastTransactionKey: "txrd_a01jxyz0123456789",
    transactionKey: "DEPRECATED_SHOULD_BE_IGNORED",
    card: { issuerCode: "41", acquirerCode: "41", number: "4330****1234***", installmentPlanMonths: 0, approveNo: "00000000" },
    easyPay: null,
    ...over,
  };
}

const res = (status: number, body: unknown) => ({ kind: "response" as const, status, body: typeof body === "string" ? body : JSON.stringify(body) });

describe("buildTossConfirmRequest / buildTossLookupRequest", () => {
  it("sends paymentKey, orderId, the SERVER amount as a JSON number and the fixed Idempotency-Key, no secret", () => {
    const r = buildTossConfirmRequest(INPUT);
    expect(r.method).toBe("POST");
    expect(r.path).toBe("/v1/payments/confirm");
    expect(r.headers).toEqual({ "Content-Type": "application/json", "Idempotency-Key": INPUT.idempotencyKey });
    expect(JSON.parse(r.body!)).toEqual({ paymentKey: INPUT.providerPaymentId, orderId: INPUT.merchantPaymentRef, amount: 110000 });
    expect(Object.keys(r.headers).map((h) => h.toLowerCase())).not.toContain("authorization");
  });

  it("is deterministic: the same attempt always produces the same request (same idempotency key on retry)", () => {
    expect(buildTossConfirmRequest(INPUT)).toEqual(buildTossConfirmRequest({ ...INPUT }));
  });

  it("rejects malformed input as a programming error, without echoing values", () => {
    for (const bad of [
      { ...INPUT, amount: BigInt(0) },
      { ...INPUT, merchantPaymentRef: "short" },
      { ...INPUT, merchantPaymentRef: "has space in it" },
      { ...INPUT, providerPaymentId: "" },
      { ...INPUT, idempotencyKey: "too-short" },
      { ...INPUT, idempotencyKey: "x".repeat(301) },
    ]) {
      expect(() => buildTossConfirmRequest(bad)).toThrow(PaymentProviderInputError);
    }
    try {
      buildTossConfirmRequest({ ...INPUT, merchantPaymentRef: "secret value" });
    } catch (e) {
      expect(String(e)).not.toContain("secret value");
    }
    expect(() => buildTossConfirmRequest({ ...INPUT, amount: BigInt(Number.MAX_SAFE_INTEGER) + BigInt(1) })).toThrow(RangeError);
  });

  it("looks up by paymentKey only, path-encoded (결제창형 gsk cannot use the orderId lookup)", () => {
    expect(buildTossLookupRequest("abc/def")).toEqual({ method: "GET", path: "/v1/payments/abc%2Fdef", headers: {}, body: null });
  });
});

describe("normalizeTossMethod", () => {
  it("카드 → CARD with the issuer's English code", () => {
    expect(normalizeTossMethod({ method: "카드", card: { issuerCode: "41" } })).toEqual({
      methodType: "CARD",
      methodRaw: "카드",
      cardCompany: "SHINHAN",
      easyPayProvider: null,
      unmapped: [],
    });
  });

  it("maps both Woori codes (33 BC-acquired, W1) to WOORI", () => {
    expect(normalizeTossMethod({ method: "카드", card: { issuerCode: "W1" } }).cardCompany).toBe("WOORI");
    expect(normalizeTossMethod({ method: "카드", card: { issuerCode: "33" } }).cardCompany).toBe("WOORI");
  });

  it.each([
    ["토스페이", "TOSSPAY"],
    ["TOSSPAY", "TOSSPAY"],
    ["네이버페이", "NAVERPAY"],
    ["NAVERPAY", "NAVERPAY"],
    ["카카오페이", "KAKAOPAY"],
  ])("간편결제 with provider %s → EASY_PAY / %s", (provider, expected) => {
    const m = normalizeTossMethod({ method: "간편결제", easyPay: { provider, amount: 0, discountAmount: 0 } });
    expect(m.methodType).toBe("EASY_PAY");
    expect(m.easyPayProvider).toBe(expected);
    expect(m.unmapped).toEqual([]);
  });

  it("keeps the card issuer when an easy-pay payment was made with a registered card", () => {
    const m = normalizeTossMethod({ method: "간편결제", easyPay: { provider: "토스페이" }, card: { issuerCode: "11" } });
    expect(m).toMatchObject({ methodType: "EASY_PAY", easyPayProvider: "TOSSPAY", cardCompany: "KOOKMIN", unmapped: [] });
  });

  it.each(["가상계좌", "휴대폰", "계좌이체", "문화상품권", "도서문화상품권", "게임문화상품권"])(
    "%s → DISALLOWED with the raw label kept verbatim (A-034, A-039)",
    (label) => {
      const m = normalizeTossMethod({ method: label, card: { issuerCode: "41" }, easyPay: { provider: "토스페이" } });
      expect(m).toEqual({ methodType: "DISALLOWED", methodRaw: label, cardCompany: null, easyPayProvider: null, unmapped: [] });
      // payment-method.ts (Step 2) names the raw label `rawMethod`; the provider contract uses `methodRaw` (ARCHITECTURE §6.2).
      expect(paymentApprovalMethodColumns({ ...m, rawMethod: m.methodRaw })).toMatchObject({ method_type: "OTHER", provider_method_raw: label });
    },
  );

  it("never guesses: unknown method / issuer / easy-pay provider are reported as unmapped", () => {
    expect(normalizeTossMethod({ method: "새결제수단" })).toEqual({
      methodType: "DISALLOWED",
      methodRaw: "새결제수단",
      cardCompany: null,
      easyPayProvider: null,
      unmapped: [{ field: "method", reason: "unknown_value" }],
    });
    expect(normalizeTossMethod({ method: "카드", card: { issuerCode: "ZZ" } }).unmapped).toEqual([{ field: "cardCompany", reason: "unknown_value" }]);
    expect(normalizeTossMethod({ method: "카드" }).unmapped).toEqual([{ field: "cardCompany", reason: "missing" }]);
    expect(normalizeTossMethod({ method: "간편결제", easyPay: { provider: "미지페이" } }).unmapped).toEqual([
      { field: "easyPayProvider", reason: "unknown_value" },
    ]);
    expect(normalizeTossMethod({ method: "간편결제" }).unmapped).toEqual([{ field: "easyPayProvider", reason: "missing" }]);
    expect(normalizeTossMethod({ method: null }).unmapped).toEqual([{ field: "method", reason: "missing" }]);
    expect(normalizeTossMethod({ method: 7 }).unmapped).toEqual([{ field: "method", reason: "invalid_format" }]);
  });

  it("drops a raw label that could carry personal data (CHECK payments_provider_method_raw_ck) and flags it", () => {
    const m = normalizeTossMethod({ method: "카드 4330123412341234" });
    expect(m.methodRaw).toBeNull();
    expect(m.unmapped).toContainEqual({ field: "method", reason: "invalid_format" });
  });

  it("does not treat inherited object keys as codes", () => {
    expect(normalizeTossMethod({ method: "toString" }).unmapped).toContainEqual({ field: "method", reason: "unknown_value" });
    expect(normalizeTossMethod({ method: "카드", card: { issuerCode: "constructor" } }).cardCompany).toBeNull();
  });
});

describe("normalizeTossPayment", () => {
  it("DONE → approved facts (lastTransactionKey, never the deprecated transactionKey)", () => {
    const n = normalizeTossPayment(donePayment());
    expect(n).toEqual({
      kind: "APPROVED",
      payment: {
        providerPaymentId: INPUT.providerPaymentId,
        merchantPaymentRef: INPUT.merchantPaymentRef,
        merchantId: "tosspayments",
        approvedAmount: BigInt(110000),
        currency: "KRW",
        approvedAt: new Date("2026-11-27T12:00:05Z"),
        pgTransactionId: "txrd_a01jxyz0123456789",
        methodType: "CARD",
        methodRaw: "카드",
        cardCompany: "SHINHAN",
        easyPayProvider: null,
        unmapped: [],
      },
    });
  });

  it("reports missing approval evidence instead of inventing it (A-042: it cannot be filled in later)", () => {
    const n = normalizeTossPayment(donePayment({ approvedAt: null, lastTransactionKey: null, transactionKey: "tx_deprecated" }));
    expect(n.kind).toBe("APPROVED");
    if (n.kind !== "APPROVED") return;
    expect(n.payment.approvedAt).toBeNull();
    expect(n.payment.pgTransactionId).toBeNull();
    expect(n.payment.unmapped).toEqual([
      { field: "approvedAt", reason: "missing" },
      { field: "pgTransactionId", reason: "missing" },
    ]);
    const bad = normalizeTossPayment(donePayment({ approvedAt: "27/11/2026" }));
    expect(bad.kind === "APPROVED" && bad.payment.unmapped).toEqual([{ field: "approvedAt", reason: "invalid_format" }]);
  });

  describe("merchant id (mId) — review fix Medium #2", () => {
    it("MID-1 a valid mId is kept verbatim as merchantId, nothing unmapped", () => {
      const n = normalizeTossPayment(donePayment({ mId: "tvivarepublica" }));
      expect(n.kind === "APPROVED" && n.payment.merchantId).toBe("tvivarepublica");
      expect(n.kind === "APPROVED" && n.payment.unmapped).toEqual([]);
    });

    it.each([[undefined], [null], [""]])("MID-2 missing mId (%j) → merchantId null + unmapped(missing)", (mId) => {
      const body = donePayment({ mId });
      if (mId === undefined) delete body.mId;
      const n = normalizeTossPayment(body);
      expect(n.kind).toBe("APPROVED");
      if (n.kind !== "APPROVED") return;
      expect(n.payment.merchantId).toBeNull();
      expect(n.payment.unmapped).toEqual([{ field: "merchantId", reason: "missing" }]);
    });

    it.each([[123], [{ id: "x" }], ["mid with space"], ["m".repeat(65)], ["mid\u0000"], ["상점"]])(
      "MID-3 implausible mId %j → merchantId null + unmapped(invalid_format), never a substitute value",
      (mId) => {
        const n = normalizeTossPayment(donePayment({ mId }));
        expect(n.kind).toBe("APPROVED");
        if (n.kind !== "APPROVED") return;
        expect(n.payment.merchantId).toBeNull();
        expect(n.payment.unmapped).toEqual([{ field: "merchantId", reason: "invalid_format" }]);
      },
    );

    it("MID-4 confirm and lookup carry the same merchantId and the same unmapped flag", () => {
      const missing = res(200, { ...donePayment(), mId: undefined });
      const c = interpretTossConfirmResponse(INPUT, missing);
      const l = interpretTossLookupResponse(INPUT.providerPaymentId, missing);
      for (const r of [c, l]) {
        expect(r.kind).toBe("APPROVED");
        if (r.kind === "APPROVED") expect(r.payment.unmapped).toContainEqual({ field: "merchantId", reason: "missing" });
      }
    });
  });

  it.each([
    ["READY", "READY"],
    ["IN_PROGRESS", "AUTH_ONLY"],
    ["WAITING_FOR_DEPOSIT", "WAITING_FOR_DEPOSIT"],
    ["CANCELED", "CANCELED"],
    ["PARTIAL_CANCELED", "PARTIAL_CANCELED"],
    ["ABORTED", "ABORTED"],
    ["EXPIRED", "EXPIRED"],
  ])("status %s → REPORTED %s (a fact, not a decision)", (status, state) => {
    expect(normalizeTossPayment(donePayment({ status }))).toEqual({
      kind: "REPORTED",
      state,
      providerPaymentId: INPUT.providerPaymentId,
      merchantPaymentRef: INPUT.merchantPaymentRef,
      amount: BigInt(110000),
      currency: "KRW",
      merchantId: "tosspayments",
    });
  });

  it.each([
    [null, "not_an_object"],
    [[1], "not_an_object"],
    [{ status: "DONE" }, "payment_key_missing"],
    [{ paymentKey: "k" }, "status_missing"],
    [{ paymentKey: "k", status: "SOMETHING_NEW" }, "status_unknown"],
  ])("unreadable payload %j → UNREADABLE(%s)", (body, reason) => {
    expect(normalizeTossPayment(body)).toEqual({ kind: "UNREADABLE", reason });
  });

  it.each([
    [{ orderId: null }, "order_id_missing"],
    [{ totalAmount: "110000" }, "total_amount_invalid"],
    [{ totalAmount: 0 }, "total_amount_invalid"],
    [{ totalAmount: 1.5 }, "total_amount_invalid"],
    [{ currency: null }, "currency_invalid"],
  ])("DONE without core facts %j → UNREADABLE(%s)", (over, reason) => {
    expect(normalizeTossPayment(donePayment(over))).toEqual({ kind: "UNREADABLE", reason });
  });
});

describe("interpretTossConfirmResponse", () => {
  it("200 DONE for the same paymentKey and orderId → APPROVED (amount is NOT compared here)", () => {
    const r = interpretTossConfirmResponse(INPUT, res(200, donePayment({ totalAmount: 1000 })));
    expect(r.kind).toBe("APPROVED");
    expect(r.kind === "APPROVED" && r.payment.approvedAmount).toBe(BigInt(1000));
  });

  it("200 for another paymentKey or orderId → INDETERMINATE(response_mismatch), never trusted", () => {
    expect(interpretTossConfirmResponse(INPUT, res(200, donePayment({ paymentKey: "other" })))).toEqual({ kind: "INDETERMINATE", reason: "response_mismatch" });
    expect(interpretTossConfirmResponse(INPUT, res(200, donePayment({ orderId: "nzp_other_order_000" })))).toEqual({
      kind: "INDETERMINATE",
      reason: "response_mismatch",
    });
  });

  it("200 that is not DONE or not readable → INDETERMINATE", () => {
    expect(interpretTossConfirmResponse(INPUT, res(200, donePayment({ status: "IN_PROGRESS" })))).toEqual({ kind: "INDETERMINATE", reason: "unexpected_status" });
    expect(interpretTossConfirmResponse(INPUT, res(200, "<html>gateway</html>"))).toEqual({ kind: "INDETERMINATE", reason: "unreadable" });
  });

  it.each(["REJECT_CARD_PAYMENT", "REJECT_CARD_COMPANY", "INVALID_STOPPED_CARD", "EXCEED_MAX_DAILY_PAYMENT_COUNT", "FDS_ERROR"])(
    "4xx %s → DECLINED",
    (code) => {
      const status = code.startsWith("REJECT") || code === "FDS_ERROR" ? 403 : 400;
      expect(interpretTossConfirmResponse(INPUT, res(status, { code, message: "결제 승인이 거절되었습니다." }))).toEqual({
        kind: "DECLINED",
        code,
        message: "결제 승인이 거절되었습니다.",
      });
    },
  );

  it.each([
    [400, "ALREADY_PROCESSED_PAYMENT", "already_processed"],
    [400, "ALREADY_PROCESSING_REQUEST", "processing"],
    [409, "IDEMPOTENT_REQUEST_PROCESSING", "processing"],
    [404, "NOT_FOUND_PAYMENT", "not_found"],
    [404, "NOT_FOUND_PAYMENT_SESSION", "not_found"],
    [400, "PROVIDER_ERROR", "server_error"],
    [400, "CARD_PROCESSING_ERROR", "server_error"],
    [401, "UNAUTHORIZED_KEY", "auth_or_config"],
    [400, "INVALID_API_KEY", "auth_or_config"],
    [403, "FORBIDDEN_REQUEST", "auth_or_config"],
    [400, "UNAPPROVED_ORDER_ID", "unclassified"],
    [400, "BRAND_NEW_CODE", "unclassified"],
    [500, "FAILED_PAYMENT_INTERNAL_SYSTEM_PROCESSING", "server_error"],
    [500, "UNKNOWN_PAYMENT_ERROR", "server_error"],
    [503, "REJECT_CARD_PAYMENT", "server_error"],
    [429, "REJECT_CARD_PAYMENT", "rate_limited"],
  ])("%i %s → INDETERMINATE(%s) — never a failure", (status, code, reason) => {
    expect(interpretTossConfirmResponse(INPUT, res(status, { code, message: "m" }))).toEqual({ kind: "INDETERMINATE", reason });
  });

  it("transport failures and timeouts → INDETERMINATE", () => {
    expect(interpretTossConfirmResponse(INPUT, { kind: "timeout" })).toEqual({ kind: "INDETERMINATE", reason: "timeout" });
    expect(interpretTossConfirmResponse(INPUT, { kind: "transport_error" })).toEqual({ kind: "INDETERMINATE", reason: "transport_error" });
    expect(interpretTossConfirmResponse(INPUT, res(400, "not json"))).toEqual({ kind: "INDETERMINATE", reason: "unreadable" });
    expect(interpretTossConfirmResponse(INPUT, res(302, ""))).toEqual({ kind: "INDETERMINATE", reason: "unexpected_status" });
  });

  it("forwards a decline message only when it cannot carry personal data", () => {
    const r = interpretTossConfirmResponse(INPUT, res(403, { code: "REJECT_CARD_PAYMENT", message: "카드 4330123412341234 거절, 문의 a@b.c" }));
    expect(r).toEqual({ kind: "DECLINED", code: "REJECT_CARD_PAYMENT" });
  });

  it("every documented decline code is classified DECLINED on 4xx", () => {
    for (const code of TOSS_CONFIRM_DECLINE_CODES) expect(interpretTossConfirmResponse(INPUT, res(400, { code })).kind).toBe("DECLINED");
  });
});

describe("interpretTossLookupResponse", () => {
  const key = INPUT.providerPaymentId;

  it("200 DONE → APPROVED, 200 other states → REPORTED", () => {
    expect(interpretTossLookupResponse(key, res(200, donePayment())).kind).toBe("APPROVED");
    expect(interpretTossLookupResponse(key, res(200, donePayment({ status: "EXPIRED" })))).toMatchObject({ kind: "REPORTED", state: "EXPIRED" });
  });

  it("an answer for another paymentKey is not trusted", () => {
    expect(interpretTossLookupResponse(key, res(200, donePayment({ paymentKey: "other" })))).toEqual({ kind: "INDETERMINATE", reason: "response_mismatch" });
  });

  it.each([
    [404, { code: "NOT_FOUND_PAYMENT" }, { kind: "NOT_FOUND" }],
    [404, { code: "NOT_FOUND" }, { kind: "NOT_FOUND" }],
    [404, { code: "SOMETHING" }, { kind: "INDETERMINATE", reason: "unclassified" }],
    [403, { code: "FORBIDDEN_CONSECUTIVE_REQUEST" }, { kind: "INDETERMINATE", reason: "rate_limited" }],
    [429, {}, { kind: "INDETERMINATE", reason: "rate_limited" }],
    [401, { code: "UNAUTHORIZED_KEY" }, { kind: "INDETERMINATE", reason: "auth_or_config" }],
    [500, { code: "FAILED_PAYMENT_INTERNAL_SYSTEM_PROCESSING" }, { kind: "INDETERMINATE", reason: "server_error" }],
    [400, "garbage", { kind: "INDETERMINATE", reason: "unreadable" }],
  ])("%i %j → %j", (status, body, expected) => {
    expect(interpretTossLookupResponse(key, res(status, body))).toEqual(expected);
  });

  it("200 with an unreadable body → UNREADABLE; transport problems → INDETERMINATE", () => {
    expect(interpretTossLookupResponse(key, res(200, "{"))).toEqual({ kind: "UNREADABLE", reason: "not_an_object" });
    expect(interpretTossLookupResponse(key, { kind: "timeout" })).toEqual({ kind: "INDETERMINATE", reason: "timeout" });
  });
});
