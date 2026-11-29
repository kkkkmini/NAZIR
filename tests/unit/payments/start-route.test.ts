/** Payment start: request parsing, merchant reference, D1 boundary (no database — see tests/contract/schema/payment-start.test.ts). */
import { describe, expect, it } from "vitest";
import { MERCHANT_PAYMENT_REF } from "@/server/payments/providers/types";
import { holdTimeSufficient, MIN_START_HOLD_MS, newMerchantPaymentRef } from "@/server/payments/start-payment";
import { parseStartBody } from "@/server/payments/start-route";

const req = (body: string, type = "application/json") => new Request("https://example.invalid/x", { method: "POST", headers: { "content-type": type }, body });

describe("parseStartBody", () => {
  it("accepts exactly { methodType: CARD | EASY_PAY }", async () => {
    expect(await parseStartBody(req('{"methodType":"CARD"}'))).toBe("CARD");
    expect(await parseStartBody(req('{"methodType":"EASY_PAY"}'))).toBe("EASY_PAY");
  });
  it("an unsupported method value → 422 PAYMENT_METHOD_NOT_ALLOWED", async () => {
    for (const m of ["VBANK", "card", "OTHER"]) await expect(parseStartBody(req(JSON.stringify({ methodType: m })))).rejects.toMatchObject({ code: "PAYMENT_METHOD_NOT_ALLOWED" });
  });
  it("client amount / URLs / extra keys / malformed bodies → 400 VALIDATION_FAILED (the server decides the amount)", async () => {
    for (const b of ['{"methodType":"CARD","amount":1}', '{"methodType":"CARD","successUrl":"https://evil"}', "{}", "[]", "null", "not json", '{"methodType":1}', `{"methodType":"${"C".repeat(300)}"}`])
      await expect(parseStartBody(req(b))).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    await expect(parseStartBody(req('{"methodType":"CARD"}', "text/plain"))).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });
});

describe("merchant reference and D1", () => {
  it("newMerchantPaymentRef: Toss orderId format, 192-bit random, never repeats", () => {
    const refs = new Set(Array.from({ length: 200 }, () => newMerchantPaymentRef()));
    expect(refs.size).toBe(200);
    for (const r of refs) {
      expect(r).toMatch(MERCHANT_PAYMENT_REF);
      expect(r).toMatch(/^nzp_[A-Za-z0-9_-]{32}$/);
    }
  });
  it("holdTimeSufficient: 89.999 s no, 90 s yes, 91 s yes (D1)", () => {
    expect(MIN_START_HOLD_MS).toBe(90_000);
    expect(holdTimeSufficient(89_999)).toBe(false);
    expect(holdTimeSufficient(90_000)).toBe(true);
    expect(holdTimeSufficient(91_000)).toBe(true);
    expect(holdTimeSufficient(Number.NaN)).toBe(false);
  });
});
