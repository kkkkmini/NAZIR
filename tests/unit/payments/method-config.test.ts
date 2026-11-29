/** Payment-method configuration (src/server/payments/method-config.ts): one source for /payment-methods, payment start and Tx2. */
import { describe, expect, it } from "vitest";
import { DEV_PAYMENT_METHOD_CONFIG, enabledMethod, parsePaymentMethodConfig, paymentMethodStartupViolations, publicPaymentMethods } from "@/server/payments/method-config";

const FULL = {
  PAYMENT_METHODS_ENABLED: "CARD,EASY_PAY",
  PAYMENT_CARD_COMPANIES: "SHINHAN, KOOKMIN",
  PAYMENT_EASY_PAY_PROVIDERS: "TOSSPAY,NAVERPAY",
  TOSS_VARIANT_KEY_CARD: "card_ui_test",
  TOSS_VARIANT_KEY_EASY_PAY: "easy_ui_test",
};
const parse = (env: Record<string, string>, runtimeEnv: "local" | "test" | "staging" | "production" = "staging", kind: "mock" | "toss" = "toss") => parsePaymentMethodConfig(env, runtimeEnv, kind);

describe("parsePaymentMethodConfig", () => {
  it("full configuration: both methods enabled, allow-list derived from the same values", () => {
    const { config, violations } = parse(FULL);
    expect(violations).toEqual([]);
    expect(config.card).toEqual({ variantKey: "card_ui_test", cardCompanies: ["SHINHAN", "KOOKMIN"] });
    expect(config.easyPay).toEqual({ variantKey: "easy_ui_test", providers: ["TOSSPAY", "NAVERPAY"] });
    expect(config.allowList).toEqual({ card: true, cardCompanies: ["SHINHAN", "KOOKMIN"], easyPayProviders: ["TOSSPAY", "NAVERPAY"] });
  });

  it("missing values only disable their method (fail-closed, no startup violation)", () => {
    expect(parse({}).config).toMatchObject({ card: null, easyPay: null, allowList: { card: false, cardCompanies: [], easyPayProviders: [] } });
    for (const drop of ["PAYMENT_CARD_COMPANIES", "TOSS_VARIANT_KEY_CARD"] as const) {
      const { config, violations } = parse({ ...FULL, [drop]: "" });
      expect(violations).toEqual([]);
      expect(config.card).toBeNull();
      expect(config.allowList.card).toBe(false);
      expect(config.allowList.cardCompanies).toEqual([]);
      expect(config.easyPay).not.toBeNull();
    }
    for (const drop of ["PAYMENT_EASY_PAY_PROVIDERS", "TOSS_VARIANT_KEY_EASY_PAY"] as const) {
      const { config } = parse({ ...FULL, [drop]: "" });
      expect(config.easyPay).toBeNull();
      expect(config.allowList.easyPayProviders).toEqual([]);
      expect(config.card).not.toBeNull();
    }
  });

  it("contradictory combinations: values for a method that is not enabled are ignored (not offered, not allowed)", () => {
    const { config, violations } = parse({ ...FULL, PAYMENT_METHODS_ENABLED: "EASY_PAY" });
    expect(violations).toEqual([]);
    expect(config.card).toBeNull();
    expect(config.allowList).toEqual({ card: false, cardCompanies: [], easyPayProviders: ["TOSSPAY", "NAVERPAY"] });
    expect(parse({ ...FULL, PAYMENT_METHODS_ENABLED: "" }).config.allowList).toEqual({ card: false, cardCompanies: [], easyPayProviders: [] });
  });

  it("malformed values are violations (startup refuses) and disable everything; messages never echo the value", () => {
    const bad: Record<string, string>[] = [
      { PAYMENT_METHODS_ENABLED: "CARD,VBANK" },
      { PAYMENT_METHODS_ENABLED: "CARD,,EASY_PAY" },
      { PAYMENT_METHODS_ENABLED: "CARD,CARD" },
      { PAYMENT_CARD_COMPANIES: "SHINHAN,NOT_A_CARD" },
      { PAYMENT_EASY_PAY_PROVIDERS: "KAKAOPAY" },
      { TOSS_VARIANT_KEY_CARD: "has space" },
      { TOSS_VARIANT_KEY_EASY_PAY: "x".repeat(101) },
    ];
    for (const b of bad) {
      const { config, violations } = parse({ ...FULL, ...b });
      expect(violations.length).toBeGreaterThan(0);
      expect(config.allowList).toEqual({ card: false, cardCompanies: [], easyPayProviders: [] });
      expect(violations.join(" ")).not.toMatch(/VBANK|NOT_A_CARD|KAKAOPAY|has space/);
      expect(paymentMethodStartupViolations({ ...FULL, ...b }, "production", "toss").length).toBeGreaterThan(0);
    }
  });

  it("local/test + Mock with nothing set: documented development defaults; any variable set → strict parsing", () => {
    expect(parse({}, "local", "mock").config).toBe(DEV_PAYMENT_METHOD_CONFIG);
    expect(parse({}, "test", "mock").config).toBe(DEV_PAYMENT_METHOD_CONFIG);
    expect(parse({}, "staging", "mock").config.card).toBeNull(); // never defaults outside local/test
    expect(parse({}, "local", "toss").config.card).toBeNull();
    expect(parse({ PAYMENT_METHODS_ENABLED: "EASY_PAY", PAYMENT_EASY_PAY_PROVIDERS: "TOSSPAY", TOSS_VARIANT_KEY_EASY_PAY: "e" }, "local", "mock").config).toMatchObject({ card: null, easyPay: { providers: ["TOSSPAY"] } });
  });
});

describe("shared views of the one configuration", () => {
  it("enabledMethod / publicPaymentMethods agree with the allow-list; the public list never shows a variantKey", () => {
    const { config } = parse({ ...FULL, PAYMENT_METHODS_ENABLED: "CARD" });
    expect(enabledMethod(config, "CARD")).toMatchObject({ variantKey: "card_ui_test" });
    expect(enabledMethod(config, "EASY_PAY")).toBeNull();
    const pub = publicPaymentMethods(config);
    expect(pub).toEqual({ methods: [{ methodType: "CARD", cardCompanies: ["SHINHAN", "KOOKMIN"] }] });
    expect(JSON.stringify(pub)).not.toContain("variantKey");
    expect(publicPaymentMethods(parse({}).config)).toEqual({ methods: [] });
  });
});

describe("GET /payment-methods handler", () => {
  it("answers the enabled methods only (no-store); a configuration error answers 500 and offers nothing", async () => {
    const { handlePaymentMethods } = await import("@/server/payments/methods-route");
    const ok = handlePaymentMethods(() => parse({ ...FULL, PAYMENT_METHODS_ENABLED: "EASY_PAY" }).config);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect(await ok.json()).toEqual({ methods: [{ methodType: "EASY_PAY", easyPayProviders: ["TOSSPAY", "NAVERPAY"] }] });
    const err = handlePaymentMethods(() => {
      throw new Error("bad config");
    });
    expect(err.status).toBe(500);
    expect(JSON.stringify(await err.json())).not.toContain("methods");
  });
});
