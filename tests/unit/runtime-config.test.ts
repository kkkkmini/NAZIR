import { describe, expect, it } from "vitest";
import { ConfigError, loadRuntimeConfig } from "@/server/config/runtime-config";

const METHODS = { NAZIR_PAYMENT_METHODS: "CARD,TOSSPAY,NAVERPAY", NAZIR_CARD_COMPANIES: "SHINHAN" };
const TOSS_TEST = { TOSS_CLIENT_KEY: "test_gck_abc123", TOSS_SECRET_KEY: "test_gsk_abc123", TOSS_EXPECTED_MIDS: "mid_stage_a", ...METHODS };
const TOSS_LIVE = {
  TOSS_CLIENT_KEY: "live_gck_abc123",
  TOSS_SECRET_KEY: "live_gsk_abc123",
  TOSS_SECURITY_KEY: "sec_dummy",
  TOSS_EXPECTED_MIDS: "mid_prod_a,mid_prod_b",
  ...METHODS,
};
const NICE = {
  NICE_CLIENT_ID: "nice-prod-client",
  NICE_CLIENT_SECRET: "dummy",
  NICE_ALLOWED_CLIENT_IDS: "nice-prod-client",
};
const PROD_OK = {
  NAZIR_RUNTIME_ENV: "production",
  PAYMENT_PROVIDER: "toss",
  IDENTITY_PROVIDER: "nice",
  ...TOSS_LIVE,
  ...NICE,
};

function violationsOf(env: Record<string, string>): string[] {
  try {
    loadRuntimeConfig(env);
  } catch (e) {
    if (e instanceof ConfigError) return e.violations;
    throw e;
  }
  return [];
}

describe("provider stage guard (ARCHITECTURE §6.5)", () => {
  it("rejects live Toss credentials on Preview even with a production runtime setting", () => {
    expect(violationsOf({ ...PROD_OK, VERCEL_ENV: "preview" })).toContain("Vercel Preview requires Toss test_ keys");
  });

  it("requires the merchant allowlist for Toss sandbox with mock identity on Preview", () => {
    const preview = { ...TOSS_TEST, VERCEL_ENV: "preview", NAZIR_RUNTIME_ENV: "test", PAYMENT_PROVIDER: "toss", IDENTITY_PROVIDER: "mock" };
    expect(violationsOf({ ...preview, TOSS_EXPECTED_MIDS: "" })).toContain(
      "Vercel Preview test requires TOSS_EXPECTED_MIDS (the Toss mId allowlist for approvals, H2)",
    );
    expect(loadRuntimeConfig(preview)).toMatchObject({
      payment: { kind: "toss", stage: "SANDBOX", toss: { expectedMerchantIds: ["mid_stage_a"] } },
      identity: { kind: "mock", stage: "MOCK" },
    });
  });

  it("Unit 3d / E-012: an otherwise correct production Toss configuration is refused until the webhook signature key is verified", () => {
    expect(violationsOf(PROD_OK)).toEqual(["production Toss payments are blocked until E-012 (webhook signature key for 결제창형 MIDs) is verified"]);
  });

  it("PRV-01: missing NAZIR_RUNTIME_ENV is treated as production and rejects Mock", () => {
    const v = violationsOf({ PAYMENT_PROVIDER: "mock", IDENTITY_PROVIDER: "mock" });
    expect(v.join("\n")).toMatch(/Mock payment provider is not allowed in production/);
    expect(v.join("\n")).toMatch(/Mock identity provider is never allowed in production/);
  });

  it("PRV-01: missing NAZIR_RUNTIME_ENV with nothing configured fails (no silent mock default)", () => {
    expect(violationsOf({}).length).toBeGreaterThan(0);
  });

  it("PRV-01: unknown NAZIR_RUNTIME_ENV value is treated as production", () => {
    const v = violationsOf({ NAZIR_RUNTIME_ENV: "prod", PAYMENT_PROVIDER: "mock", IDENTITY_PROVIDER: "nice", ...NICE });
    expect(v.join("\n")).toMatch(/not allowed in production/);
  });

  it("PRV-02: production with Mock payment fails", () => {
    expect(violationsOf({ ...PROD_OK, PAYMENT_PROVIDER: "mock" }).join("\n")).toMatch(/Mock payment/);
  });

  it("PRV-02: production with Mock identity fails (D-013)", () => {
    expect(violationsOf({ ...PROD_OK, IDENTITY_PROVIDER: "mock" }).join("\n")).toMatch(/Mock identity/);
  });

  it("PRV-03: production with Toss test_ keys fails", () => {
    expect(violationsOf({ ...PROD_OK, ...TOSS_TEST }).join("\n")).toMatch(/requires Toss live_ keys/);
  });

  it("PRV-03: mismatched Toss key set fails", () => {
    const v = violationsOf({ ...PROD_OK, TOSS_SECRET_KEY: "test_gsk_abc123" });
    expect(v.join("\n")).toMatch(/same key set/);
  });

  it("PRV-03: API individual integration keys (ck/sk) are rejected for the payment window flow (D-010)", () => {
    const v = violationsOf({ ...PROD_OK, TOSS_CLIENT_KEY: "live_ck_abc", TOSS_SECRET_KEY: "live_sk_abc" });
    expect(v.join("\n")).toMatch(/API individual integration keys \(ck\/sk\) are not allowed/);
  });

  it("PRV-03: production without Toss security key fails", () => {
    const { TOSS_SECURITY_KEY: _omit, ...rest } = PROD_OK;
    void _omit;
    expect(violationsOf(rest).join("\n")).toMatch(/TOSS_SECURITY_KEY/);
  });

  const STAGING_NICE = {
    NICE_CLIENT_ID: "nice-stg-client",
    NICE_CLIENT_SECRET: "dummy",
    NICE_ALLOWED_CLIENT_IDS: "nice-stg-client",
  };

  it("PRV-04: staging with Toss live_ keys fails", () => {
    const v = violationsOf({
      NAZIR_RUNTIME_ENV: "staging",
      PAYMENT_PROVIDER: "toss",
      IDENTITY_PROVIDER: "nice",
      ...TOSS_LIVE,
      ...STAGING_NICE,
    });
    expect(v.join("\n")).toMatch(/only allowed in production/);
  });

  it("staging: Mock payment and Mock identity are both rejected (A-024)", () => {
    const v = violationsOf({ NAZIR_RUNTIME_ENV: "staging", PAYMENT_PROVIDER: "mock", IDENTITY_PROVIDER: "mock" }).join("\n");
    expect(v).toMatch(/Mock payment provider is not allowed in staging/);
    expect(v).toMatch(/Mock identity provider is not allowed in staging/);
    expect(
      violationsOf({ NAZIR_RUNTIME_ENV: "staging", PAYMENT_PROVIDER: "toss", IDENTITY_PROVIDER: "mock", ...TOSS_TEST }).join("\n"),
    ).toMatch(/Mock identity provider is not allowed in staging/);
  });

  it("staging: Toss test keys + NICE is accepted as SANDBOX/SANDBOX", () => {
    const c = loadRuntimeConfig({
      NAZIR_RUNTIME_ENV: "staging",
      PAYMENT_PROVIDER: "toss",
      IDENTITY_PROVIDER: "nice",
      ...TOSS_TEST,
      ...STAGING_NICE,
    });
    expect(c.payment.stage).toBe("SANDBOX");
    expect(c.identity.stage).toBe("SANDBOX");
    expect(c.mockControlRoutesEnabled).toBe(false);
  });

  it("PRV-05: Mock control routes are enabled only in local/test", () => {
    expect(loadRuntimeConfig({ NAZIR_RUNTIME_ENV: "local" }).mockControlRoutesEnabled).toBe(true);
    expect(loadRuntimeConfig({ NAZIR_RUNTIME_ENV: "test" }).mockControlRoutesEnabled).toBe(true);
    expect(loadRuntimeConfig({ NAZIR_RUNTIME_ENV: "staging", PAYMENT_PROVIDER: "toss", IDENTITY_PROVIDER: "nice", ...TOSS_TEST, NICE_CLIENT_ID: "n", NICE_CLIENT_SECRET: "s" }).mockControlRoutesEnabled).toBe(false);
  });

  it("PRV-07: production with NICE settings missing fails", () => {
    const v = violationsOf({ ...PROD_OK, NICE_CLIENT_SECRET: "" });
    expect(v.join("\n")).toMatch(/NICE_CLIENT_ID and NICE_CLIENT_SECRET/);
  });

  it("PRV-07: production NICE client id must be in the environment allow-list", () => {
    expect(violationsOf({ ...PROD_OK, NICE_ALLOWED_CLIENT_IDS: "" }).join("\n")).toMatch(/NICE_ALLOWED_CLIENT_IDS/);
    expect(violationsOf({ ...PROD_OK, NICE_ALLOWED_CLIENT_IDS: "other" }).join("\n")).toMatch(/not in NICE_ALLOWED/);
  });

  it("local defaults to Mock providers", () => {
    const c = loadRuntimeConfig({ NAZIR_RUNTIME_ENV: "local" });
    expect(c.payment.kind).toBe("mock");
    expect(c.identity.kind).toBe("mock");
  });

  it("local rejects Toss live_ keys", () => {
    const v = violationsOf({ NAZIR_RUNTIME_ENV: "local", PAYMENT_PROVIDER: "toss", ...TOSS_LIVE });
    expect(v.join("\n")).toMatch(/only allowed in production/);
  });

  it("error messages never contain secret values", () => {
    try {
      loadRuntimeConfig({ ...PROD_OK, TOSS_SECRET_KEY: "test_gsk_SUPERSECRET" });
    } catch (e) {
      expect(String((e as Error).message)).not.toContain("SUPERSECRET");
    }
  });
});

describe("H2 TOSS_EXPECTED_MIDS (user decision 2026-11-28)", () => {
  it("staging / production with Toss and no (or a blank) allowlist refuse to start", () => {
    for (const env of [
      { ...PROD_OK },
      { NAZIR_RUNTIME_ENV: "staging", PAYMENT_PROVIDER: "toss", IDENTITY_PROVIDER: "nice", ...TOSS_TEST, NICE_CLIENT_ID: "n", NICE_CLIENT_SECRET: "s" },
    ]) {
      for (const mids of [undefined, "", "   "]) {
        const e: Record<string, string> = { ...env };
        if (mids === undefined) delete e.TOSS_EXPECTED_MIDS;
        else e.TOSS_EXPECTED_MIDS = mids;
        expect(violationsOf(e).join("\n")).toMatch(/requires TOSS_EXPECTED_MIDS/);
      }
    }
  });

  it("several ids are accepted, trimmed, order kept", () => {
    const STG = { NAZIR_RUNTIME_ENV: "staging", PAYMENT_PROVIDER: "toss", IDENTITY_PROVIDER: "nice", ...TOSS_TEST, NICE_CLIENT_ID: "n", NICE_CLIENT_SECRET: "s" };
    expect(loadRuntimeConfig({ ...STG, TOSS_EXPECTED_MIDS: " mid_a , mid.b-2 " }).payment.toss?.expectedMerchantIds).toEqual(["mid_a", "mid.b-2"]);
  });

  it.each([
    ["empty entry", "mid_a,,mid_b", /entry 2 is empty/],
    ["trailing comma", "mid_a,", /entry 2 is empty/],
    ["invalid characters", "mid a", /entry 1 has an invalid format/],
    ["too long", "m".repeat(65), /invalid format/],
    ["duplicate", "mid_a,mid_a", /entry 2 is a duplicate/],
  ])("rejects %s (the value is never echoed)", (_n, mids, re) => {
    const v = violationsOf({ ...PROD_OK, TOSS_EXPECTED_MIDS: mids }).join("\n");
    expect(v).toMatch(re);
    if (mids.length > 3) expect(v).not.toContain(mids);
  });

  it("local / test with Toss: optional; an empty allowlist simply means nothing can be sold (fail-closed at sale time)", () => {
    const c = loadRuntimeConfig({ NAZIR_RUNTIME_ENV: "local", PAYMENT_PROVIDER: "toss", TOSS_CLIENT_KEY: "test_gck_x", TOSS_SECRET_KEY: "test_gsk_x" });
    expect(c.payment.toss?.expectedMerchantIds).toEqual([]);
  });
});

describe("Unit 3d: Toss payment window keys (D-010) and the E-012 production gate", () => {
  const STG = { NAZIR_RUNTIME_ENV: "staging", PAYMENT_PROVIDER: "toss", IDENTITY_PROVIDER: "nice", NICE_CLIENT_ID: "n", NICE_CLIENT_SECRET: "s", TOSS_EXPECTED_MIDS: "mid_a", ...METHODS };
  it("Sandbox widget keys test_gck / test_gsk are accepted (SANDBOX), including docs-style keys with underscores", () => {
    const c = loadRuntimeConfig({ ...STG, TOSS_CLIENT_KEY: "test_gck_docs_Ovk5rk1Ew", TOSS_SECRET_KEY: "test_gsk_docs_OaPz8L5K" });
    expect(c.payment).toMatchObject({ kind: "toss", stage: "SANDBOX", toss: { keyMode: "test" } });
  });
  it.each([
    ["ck/sk pair", "test_ck_a", "test_sk_a", /API individual integration keys/],
    ["gck with sk", "test_gck_a", "test_sk_a", /API individual integration keys/],
    ["ck with gsk", "test_ck_a", "test_gsk_a", /API individual integration keys/],
    ["test client with live secret", "test_gck_a", "live_gsk_a", /same key set/],
    ["secret in the client slot", "test_gsk_a", "test_gck_a", /must look like/],
    ["unknown shape", "gck_a", "gsk_a", /must look like/],
  ])("rejects %s", (_n, ck, sk, re) => {
    expect(violationsOf({ ...STG, TOSS_CLIENT_KEY: ck, TOSS_SECRET_KEY: sk }).join("\n")).toMatch(re);
  });
  it("live widget keys are production-only, and production is still refused (E-012) — TOSS_SECURITY_KEY stays required", () => {
    expect(violationsOf({ ...STG, TOSS_CLIENT_KEY: "live_gck_a", TOSS_SECRET_KEY: "live_gsk_a" }).join("\n")).toMatch(/only allowed in production/);
    const noSec: Record<string, string> = { ...PROD_OK };
    delete noSec.TOSS_SECURITY_KEY;
    const v = violationsOf(noSec).join("\n");
    expect(v).toMatch(/requires TOSS_SECURITY_KEY/);
    expect(v).toMatch(/blocked until E-012/);
  });
});

describe("Unit 4: server payment method allowlist (NAZIR_PAYMENT_METHODS / NAZIR_CARD_COMPANIES) and TOSS_VARIANT_KEY", () => {
  const STG = { NAZIR_RUNTIME_ENV: "staging", PAYMENT_PROVIDER: "toss", IDENTITY_PROVIDER: "nice", NICE_CLIENT_ID: "n", NICE_CLIENT_SECRET: "s", ...TOSS_TEST };
  it("local/test default excludes KakaoPay and has no approved card issuer", () => {
    expect(loadRuntimeConfig({ NAZIR_RUNTIME_ENV: "local" }).payment.methods).toEqual({ enabled: ["CARD", "TOSSPAY", "NAVERPAY"], cardCompanies: [] });
  });
  it("accepts an explicit KakaoPay opt-in in test", () => {
    expect(loadRuntimeConfig({ NAZIR_RUNTIME_ENV: "test", NAZIR_PAYMENT_METHODS: "KAKAOPAY" }).payment.methods.enabled).toEqual(["KAKAOPAY"]);
  });
  it("explicit lists are trimmed and kept in order", () => {
    expect(loadRuntimeConfig({ ...STG, NAZIR_PAYMENT_METHODS: " TOSSPAY , CARD ", NAZIR_CARD_COMPANIES: "KOOKMIN, SHINHAN" }).payment.methods).toEqual({ enabled: ["TOSSPAY", "CARD"], cardCompanies: ["KOOKMIN", "SHINHAN"] });
    expect(loadRuntimeConfig({ ...STG, NAZIR_PAYMENT_METHODS: "NAVERPAY", NAZIR_CARD_COMPANIES: "" }).payment.methods.enabled).toEqual(["NAVERPAY"]);
  });
  it.each([
    ["staging without NAZIR_PAYMENT_METHODS", { NAZIR_PAYMENT_METHODS: "" }, /requires NAZIR_PAYMENT_METHODS/],
    ["KakaoPay in shared staging", { NAZIR_PAYMENT_METHODS: "CARD,KAKAOPAY" }, /KAKAOPAY is restricted to local\/test/],
    ["a non-Phase-1 method", { NAZIR_PAYMENT_METHODS: "CARD,PAYCO" }, /entry 2 is not a Phase 1 method/],
    ["a duplicate method", { NAZIR_PAYMENT_METHODS: "CARD,CARD" }, /entry 2 is a duplicate/],
    ["an empty method entry", { NAZIR_PAYMENT_METHODS: "CARD,,TOSSPAY" }, /entry 2 is empty/],
    ["CARD enabled without approved issuers (D-012)", { NAZIR_CARD_COMPANIES: "" }, /requires NAZIR_CARD_COMPANIES/],
    ["a malformed issuer code", { NAZIR_CARD_COMPANIES: "shinhan" }, /invalid format/],
    ["a malformed variant key", { TOSS_VARIANT_KEY: "a b" }, /TOSS_VARIANT_KEY has an invalid format/],
  ])("rejects %s", (_n, o, re) => {
    expect(violationsOf({ ...STG, ...o } as Record<string, string>).join("\n")).toMatch(re);
  });
  it("TOSS_VARIANT_KEY is optional and public", () => {
    expect(loadRuntimeConfig(STG).payment.toss?.variantKey).toBeNull();
    expect(loadRuntimeConfig({ ...STG, TOSS_VARIANT_KEY: "DEFAULT_ui-1" }).payment.toss?.variantKey).toBe("DEFAULT_ui-1");
  });
  it("Unit 5: TOSS_CONFIRM_TIMEOUT_MS defaults to 60000 (A-031) and must be 1000..120000", () => {
    expect(loadRuntimeConfig(STG).payment.toss?.confirmTimeoutMs).toBe(60_000);
    expect(loadRuntimeConfig({ ...STG, TOSS_CONFIRM_TIMEOUT_MS: "30000" }).payment.toss?.confirmTimeoutMs).toBe(30_000);
    for (const v of ["999", "120001", "60s", "-1"]) expect(violationsOf({ ...STG, TOSS_CONFIRM_TIMEOUT_MS: v } as Record<string, string>).join("\n")).toMatch(/TOSS_CONFIRM_TIMEOUT_MS/);
  });
});
