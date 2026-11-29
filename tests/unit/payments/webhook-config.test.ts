/** Webhook operation mode + Toss signature verification (E-012 alternative; not wired into startup). */
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseWebhookOperation, verifyTossWebhookSignature, webhookMayChangeState } from "@/server/payments/webhook-config";

const KEY = "sec_" + "k".repeat(30);
const ON = { PAYMENT_WEBHOOK_ENABLED: "true", TOSS_SECURITY_KEY: KEY, TOSS_SECURITY_KEY_MID: "mid_a", TOSS_EXPECTED_MIDS: "mid_a,mid_b" };

describe("parseWebhookOperation", () => {
  it("unset = disabled: no state change by webhooks; local/test need nothing else", () => {
    const r = parseWebhookOperation({}, "local", "toss");
    expect(r).toEqual({ config: { enabled: false, signing: null }, violations: [] });
    expect(webhookMayChangeState(r.config)).toBe(false);
  });
  it("disabled in staging/production with Toss requires the recovery and reconciliation declarations", () => {
    expect(parseWebhookOperation({}, "production", "toss").violations).toHaveLength(2);
    expect(parseWebhookOperation({ PAYMENT_RECOVERY_SCHEDULED: "true", PAYMENT_RECONCILIATION_SCHEDULED: "true" }, "production", "toss").violations).toEqual([]);
    expect(parseWebhookOperation({ PAYMENT_RECOVERY_SCHEDULED: "yes", PAYMENT_RECONCILIATION_SCHEDULED: "true" }, "staging", "toss").violations.length).toBeGreaterThan(0);
  });
  it("enabled requires the key, its MID, and that MID among the expected MIDs", () => {
    expect(parseWebhookOperation(ON, "production", "toss")).toEqual({ config: { enabled: true, signing: { securityKey: KEY, merchantId: "mid_a" } }, violations: [] });
    expect(webhookMayChangeState(parseWebhookOperation(ON, "production", "toss").config)).toBe(true);
    for (const bad of [{ TOSS_SECURITY_KEY: "" }, { TOSS_SECURITY_KEY_MID: "" }, { TOSS_SECURITY_KEY_MID: "mid_other_store" }, { TOSS_EXPECTED_MIDS: "" }]) {
      const r = parseWebhookOperation({ ...ON, ...bad }, "production", "toss");
      expect(r.violations.length).toBeGreaterThan(0);
      expect(webhookMayChangeState(r.config)).toBe(false);
    }
    expect(parseWebhookOperation(ON, "local", "mock").violations).toContain("PAYMENT_WEBHOOK_ENABLED=true needs PAYMENT_PROVIDER=toss");
    expect(parseWebhookOperation({ PAYMENT_WEBHOOK_ENABLED: "1" }, "local", "toss").violations).toEqual(['PAYMENT_WEBHOOK_ENABLED must be "true" or "false"']);
  });
  it("violations never echo the key", () => {
    for (const v of parseWebhookOperation({ ...ON, TOSS_SECURITY_KEY_MID: "x" }, "production", "toss").violations) expect(v).not.toContain(KEY);
  });
});

describe("verifyTossWebhookSignature", () => {
  const body = '{"eventType":"PAYMENT_STATUS_CHANGED","data":{}}';
  const time = "2026-12-01T12:00:00+09:00";
  const now = new Date("2026-12-01T03:01:00Z");
  const sig = (k = KEY, b = body, t = time) => createHmac("sha256", k).update(`${b}:${t}`).digest("base64");
  const check = (o: Partial<Parameters<typeof verifyTossWebhookSignature>[0]>) => verifyTossWebhookSignature({ rawBody: body, transmissionTime: time, signatureHeader: `v1:${sig()}`, securityKey: KEY, now, ...o });
  it("valid single / one-of-several signatures", () => {
    expect(check({})).toEqual({ ok: true });
    expect(check({ signatureHeader: `v1:${sig("other_key_000000000000")},v1:${sig()}` })).toEqual({ ok: true });
  });
  it("tampered body, other key, missing header, unsigned, stale (> 5 min), bad time → refused", () => {
    expect(check({ rawBody: body + " " })).toEqual({ ok: false, reason: "mismatch" });
    expect(check({ securityKey: "other_key_000000000000" })).toEqual({ ok: false, reason: "mismatch" });
    expect(check({ signatureHeader: null })).toEqual({ ok: false, reason: "missing_header" });
    expect(check({ transmissionTime: null })).toEqual({ ok: false, reason: "missing_header" });
    expect(check({ signatureHeader: sig() })).toEqual({ ok: false, reason: "malformed" });
    expect(check({ now: new Date("2026-12-01T03:06:00Z") })).toEqual({ ok: false, reason: "stale" });
    expect(check({ transmissionTime: "yesterday" })).toEqual({ ok: false, reason: "bad_time" });
  });
});
