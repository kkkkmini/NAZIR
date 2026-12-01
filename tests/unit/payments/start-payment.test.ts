/**
 * SP-U01~SP-U14 (Step 6 unit 4) — pure parts of payment start: the strict body, Q-011 boundary (µs), the Toss
 * orderId / orderName rules, the server method policy, the window → request mapping, and the return route's
 * no-state-change hand-off.
 */
import { describe, expect, it } from "vitest";
import { mapTossPaymentMethod } from "../../../src/components/order/toss-method";
import type { PaymentMethodsConfig } from "../../../src/server/config/runtime-config";
import { AppError } from "../../../src/server/lib/errors";
import { approvalAllowList, approvalPolicyFor, checkRequestedMethod, publicPaymentMethods } from "../../../src/server/payments/method-policy";
import { handleTossReturn } from "../../../src/server/payments/return-route";
import {
  checkoutOrderName,
  MIN_HOLD_REMAINING_FOR_START_MS,
  newMerchantPaymentRef,
  parseStartPaymentBody,
  startHoldCheck,
} from "../../../src/server/payments/start-payment";

const code = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return e instanceof AppError ? e.code : "OTHER";
  }
  return "NONE";
};
const ALL: PaymentMethodsConfig = { enabled: ["CARD", "TOSSPAY", "NAVERPAY"], cardCompanies: ["SHINHAN", "HYUNDAI"] };

describe("payment start body (strict: the method only)", () => {
  it("SP-U01 accepts exactly CARD or EASY_PAY with a Phase 1 provider", () => {
    expect(parseStartPaymentBody({ methodType: "CARD" })).toEqual({ methodType: "CARD" });
    expect(parseStartPaymentBody({ methodType: "EASY_PAY", easyPayProvider: "TOSSPAY" })).toEqual({ methodType: "EASY_PAY", easyPayProvider: "TOSSPAY" });
    expect(parseStartPaymentBody({ methodType: "EASY_PAY", easyPayProvider: "NAVERPAY" })).toEqual({ methodType: "EASY_PAY", easyPayProvider: "NAVERPAY" });
  });
  it("SP-U02 refuses any client amount / URL / extra field, and unknown methods as NOT_ALLOWED", () => {
    expect(code(() => parseStartPaymentBody({ methodType: "CARD", amount: 1 }))).toBe("VALIDATION_FAILED");
    expect(code(() => parseStartPaymentBody({ methodType: "CARD", successUrl: "https://evil.example" }))).toBe("VALIDATION_FAILED");
    expect(code(() => parseStartPaymentBody({ methodType: "EASY_PAY" }))).toBe("VALIDATION_FAILED");
    expect(code(() => parseStartPaymentBody({ methodType: "EASY_PAY", easyPayProvider: "TOSSPAY", x: 1 }))).toBe("VALIDATION_FAILED");
    expect(code(() => parseStartPaymentBody({ methodType: "CARD", easyPayProvider: "TOSSPAY" }))).toBe("VALIDATION_FAILED");
    expect(code(() => parseStartPaymentBody([]))).toBe("VALIDATION_FAILED");
    expect(code(() => parseStartPaymentBody(null))).toBe("VALIDATION_FAILED");
    expect(parseStartPaymentBody({ methodType: "EASY_PAY", easyPayProvider: "KAKAOPAY" })).toEqual({ methodType: "EASY_PAY", easyPayProvider: "KAKAOPAY" });
    expect(code(() => parseStartPaymentBody({ methodType: "TRANSFER" }))).toBe("PAYMENT_METHOD_NOT_ALLOWED");
    expect(code(() => parseStartPaymentBody({ methodType: "card" }))).toBe("VALIDATION_FAILED");
  });
});

describe("Q-011 minimum remaining hold (DB-measured µs)", () => {
  const S = (s: number) => BigInt(Math.round(s * 1_000_000));
  it("SP-U03 89.999999 s refused, exactly 90 s allowed, 90.000001 s allowed; ≤ 0 is expired", () => {
    expect(MIN_HOLD_REMAINING_FOR_START_MS).toBe(90_000);
    expect(startHoldCheck(S(89))).toBe("INSUFFICIENT");
    expect(startHoldCheck(S(90) - BigInt(1))).toBe("INSUFFICIENT");
    expect(startHoldCheck(S(90))).toBe("OK");
    expect(startHoldCheck(S(90) + BigInt(1))).toBe("OK");
    expect(startHoldCheck(S(91))).toBe("OK");
    expect(startHoldCheck(BigInt(1))).toBe("INSUFFICIENT");
    expect(startHoldCheck(BigInt(0))).toBe("EXPIRED");
    expect(startHoldCheck(-S(5))).toBe("EXPIRED");
  });
});

describe("Toss window parameters", () => {
  it("SP-U04 merchant reference: Toss orderId charset, 6–64 chars, 144 random bits, unique", () => {
    const refs = new Set(Array.from({ length: 2000 }, newMerchantPaymentRef));
    expect(refs.size).toBe(2000);
    for (const r of refs) expect(r).toMatch(/^nzp_[A-Za-z0-9_-]{24}$/);
  });
  it("SP-U05 order name: title + seat count, at most 100 characters, whitespace collapsed", () => {
    expect(checkoutOrderName("뮤지컬  나지르 ", 2)).toBe("뮤지컬 나지르 2매");
    const long = checkoutOrderName("가".repeat(300), 4);
    expect(long.length).toBe(100);
    expect(long.endsWith(" 4매")).toBe(true);
  });
});

describe("server method policy (one config for display and approval)", () => {
  it("SP-U06 public view says the window selects and activation is unverified; no secrets", () => {
    const v = publicPaymentMethods(ALL);
    expect(v.selection).toBe("PROVIDER_WINDOW");
    expect(v.providerActivation).toBe("UNVERIFIED");
    expect(v.methods.map((m) => m.id)).toEqual(["CARD", "TOSSPAY", "NAVERPAY"]);
    expect(v.methods[0]).toMatchObject({ methodType: "CARD", cardCompanies: ["SHINHAN", "HYUNDAI"] });
    expect(v.methods[1]).toMatchObject({ methodType: "EASY_PAY", easyPayProvider: "TOSSPAY" });
    expect(JSON.stringify(v)).not.toMatch(/sk|secret|key/i);
  });
  it("SP-U07 approval allowlist and policy come from the same config; mock uses its own MID", () => {
    expect(approvalAllowList({ enabled: ["TOSSPAY"], cardCompanies: [] })).toEqual({ card: false, cardCompanies: [], easyPayProviders: ["TOSSPAY"] });
    expect(approvalPolicyFor({ payment: { kind: "mock", stage: "MOCK", toss: null, methods: ALL } }).expectedMerchantIds).toEqual(["mock_mid"]);
    const toss = { clientKey: "test_gck_x", secretKey: "test_gsk_x", securityKey: null, keyMode: "test" as const, expectedMerchantIds: ["m1"], variantKey: null, confirmTimeoutMs: 60_000 };
    expect(approvalPolicyFor({ payment: { kind: "toss", stage: "SANDBOX", toss, methods: ALL } })).toEqual({ allowList: approvalAllowList(ALL), expectedMerchantIds: ["m1"] });
  });
  it("SP-U08 requested method: Phase 1 enabled OK, disabled UNAVAILABLE", () => {
    const cardOnly: PaymentMethodsConfig = { enabled: ["CARD"], cardCompanies: ["SHINHAN"] };
    expect(checkRequestedMethod({ methodType: "CARD" }, cardOnly)).toBe("OK");
    expect(checkRequestedMethod({ methodType: "EASY_PAY", easyPayProvider: "NAVERPAY" }, cardOnly)).toBe("UNAVAILABLE");
    expect(checkRequestedMethod({ methodType: "EASY_PAY", easyPayProvider: "KAKAOPAY" }, ALL)).toBe("UNAVAILABLE");
  });
});

describe("Toss paymentRequest → start body (conservative)", () => {
  const allowed = { ids: ["CARD", "TOSSPAY", "NAVERPAY"], cardCompanies: ["SHINHAN"] };
  it("SP-U09 card / app card → CARD; easy pay TOSSPAY / NAVERPAY → EASY_PAY", () => {
    expect(mapTossPaymentMethod({ method: "CARD", card: {} }, allowed)).toEqual({ ok: true, body: { methodType: "CARD" } });
    expect(mapTossPaymentMethod({ method: "CARD", card: { cardCompany: "SHINHAN", useAppCardOnly: true } }, allowed)).toEqual({ ok: true, body: { methodType: "CARD" } });
    expect(mapTossPaymentMethod({ method: "CARD", card: { easyPay: "TOSSPAY" } }, allowed)).toEqual({ ok: true, body: { methodType: "EASY_PAY", easyPayProvider: "TOSSPAY" } });
    expect(mapTossPaymentMethod({ method: "CARD", card: { easyPay: "NAVERPAY", cardCompany: "HYUNDAI" } }, allowed)).toEqual({ ok: true, body: { methodType: "EASY_PAY", easyPayProvider: "NAVERPAY" } });
  });
  it("SP-U10 every other method / easy pay / issuer / malformed value is refused", () => {
    for (const m of ["TRANSFER", "VIRTUAL_ACCOUNT", "MOBILE_PHONE", "FOREIGN_EASY_PAY", "BRANDPAY", "KEYIN", "CUSTOM", "CULTURE_GIFT_CERTIFICATE"])
      expect(mapTossPaymentMethod({ method: m }, allowed)).toEqual({ ok: false, reason: "UNSUPPORTED" });
    expect(mapTossPaymentMethod({ method: "CARD", card: { easyPay: "KAKAOPAY" } }, allowed)).toEqual({ ok: false, reason: "NOT_ALLOWED" });
    expect(mapTossPaymentMethod({ method: "CARD", card: { easyPay: "KAKAOPAY" } }, { ...allowed, ids: ["KAKAOPAY"] })).toEqual({ ok: true, body: { methodType: "EASY_PAY", easyPayProvider: "KAKAOPAY" } });
    expect(mapTossPaymentMethod({ method: "CARD", card: { easyPay: "토스페이" } }, allowed)).toEqual({ ok: false, reason: "UNSUPPORTED" });
    expect(mapTossPaymentMethod({ method: "CARD", card: { cardCompany: "HYUNDAI" } }, allowed)).toEqual({ ok: false, reason: "CARD_COMPANY_NOT_ALLOWED" });
    expect(mapTossPaymentMethod({ method: "CARD", card: { cardCompany: 7 } }, allowed)).toEqual({ ok: false, reason: "CARD_COMPANY_NOT_ALLOWED" });
    expect(mapTossPaymentMethod({ method: "CARD", card: { easyPay: "NAVERPAY" } }, { ids: ["CARD", "TOSSPAY"], cardCompanies: [] })).toEqual({ ok: false, reason: "NOT_ALLOWED" });
    expect(mapTossPaymentMethod({ method: "CARD", card: {} }, { ids: ["TOSSPAY"], cardCompanies: [] })).toEqual({ ok: false, reason: "NOT_ALLOWED" });
    expect(mapTossPaymentMethod(null, allowed)).toEqual({ ok: false, reason: "UNSUPPORTED" });
    expect(mapTossPaymentMethod({ code: "CARD" }, allowed)).toEqual({ ok: false, reason: "UNSUPPORTED" });
  });
});

describe("Toss return route (neutral hand-off, no state change)", () => {
  const ORIGIN = "http://localhost:3000";
  const REF = "nzp_" + "a".repeat(24);
  const ORDER = "11111111-2222-4333-8444-555555555555";
  function deps(rows: Record<string, string>, seen: string[] = []) {
    return {
      appOrigin: () => ORIGIN,
      flow: () => null,
      tx: () => ({
        startTx: async <T,>(fn: (tx: unknown) => Promise<T>) =>
          fn({
            $executeRawUnsafe: async () => 0,
            $queryRawUnsafe: async (sql: string, ...p: unknown[]) => {
              seen.push(sql);
              return /SELECT "order_id"/.test(sql) && rows[p[0] as string] ? [{ order_id: rows[p[0] as string] }] : [];
            },
          }),
        limits: { txMaxWaitMs: 1000, txTimeoutMs: 1000, statementTimeoutMs: 1000, lockTimeoutMs: 1000 },
      }),
    };
  }
  const go = async (result: string, qs: string, rows: Record<string, string> = { [REF]: ORDER }, seen: string[] = []) => {
    const res = await handleTossReturn(new Request(`${ORIGIN}/api/v1/payments/return/toss/${result}?${qs}`), { result }, deps(rows, seen) as never);
    return { status: res.status, location: res.headers.get("location"), cache: res.headers.get("cache-control"), referrer: res.headers.get("referrer-policy") };
  };
  it("SP-U11 success / fail → 303 to the result page with only ?return=, no-store, no-referrer", async () => {
    const seen: string[] = [];
    const s = await go("success", `paymentType=NORMAL&orderId=${REF}&paymentKey=pk_secretish&amount=1000`, undefined, seen);
    expect(s).toEqual({ status: 303, location: `${ORIGIN}/booking/orders/${ORDER}/result?return=success`, cache: "no-store", referrer: "no-referrer" });
    expect(s.location).not.toContain("paymentKey");
    expect(seen.every((q) => /^\s*SELECT/i.test(q) || /^\s*SET/i.test(q))).toBe(true); // no write
    expect((await go("fail", `code=PAY_PROCESS_CANCELED&message=x&orderId=${REF}`)).location).toBe(`${ORIGIN}/booking/orders/${ORDER}/result?return=fail`);
  });
  it("SP-U12 unknown / malformed / missing ref → neutral booking page; other result → 404", async () => {
    expect((await go("success", `orderId=${REF}`, {})).location).toBe(`${ORIGIN}/booking?payment=unknown`);
    expect((await go("fail", "code=PAY_PROCESS_CANCELED")).location).toBe(`${ORIGIN}/booking?payment=unknown`);
    expect((await go("success", "orderId=../../evil")).location).toBe(`${ORIGIN}/booking?payment=unknown`);
    expect((await go("confirm", `orderId=${REF}`)).status).toBe(404);
  });
});
