/**
 * Webhook operation mode (E-012 alternative, user approval 2026-11-29 — development direction only; E-012 stays
 * UNRESOLVED and this module is NOT wired into the startup guard yet: the production condition "TOSS_SECURITY_KEY
 * required" stays as it is until the replacement safeguards are verified and the shared operating settings agreed).
 *
 * Variables (proposed names):
 *   PAYMENT_WEBHOOK_ENABLED          "true" | "false" (unset = false). Anything else is a violation.
 *   TOSS_SECURITY_KEY                webhook signing key — REQUIRED when enabled.
 *   TOSS_SECURITY_KEY_MID            the MID the security key was issued for — REQUIRED when enabled and must be one of
 *                                    TOSS_EXPECTED_MIDS (no key of another MID is ever used).
 *   PAYMENT_RECOVERY_SCHEDULED       "true" — REQUIRED in staging/production when webhooks are disabled: the operator
 *   PAYMENT_RECONCILIATION_SCHEDULED "true"   declares the recovery and reconciliation schedules (and their failure
 *                                             alerts) are in place. The guard cannot see a scheduler; it makes the
 *                                             declaration explicit and fail-closed.
 * Disabled: no webhook request may change any state (`webhookMayChangeState` = false) — there is no webhook route.
 * Enabled: every event must pass `verifyTossWebhookSignature` and then a lookup cross-check before any change.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { RuntimeEnv } from "../config/runtime-config";
import { parseExpectedMerchantIds } from "../config/runtime-config";

type Env = Record<string, string | undefined>;

export interface WebhookOperation {
  enabled: boolean;
  /** Present iff enabled. */
  signing: { securityKey: string; merchantId: string } | null;
}

function flag(raw: string | undefined, name: string, violations: string[]): boolean | null {
  const v = raw?.trim();
  if (v === undefined || v === "") return null;
  if (v === "true") return true;
  if (v === "false") return false;
  violations.push(`${name} must be "true" or "false"`);
  return null;
}

export function parseWebhookOperation(env: Env, runtimeEnv: RuntimeEnv, paymentKind: "mock" | "toss"): { config: WebhookOperation; violations: string[] } {
  const violations: string[] = [];
  const enabled = flag(env.PAYMENT_WEBHOOK_ENABLED, "PAYMENT_WEBHOOK_ENABLED", violations) ?? false;
  const strict = runtimeEnv === "staging" || runtimeEnv === "production";
  if (!enabled) {
    if (strict && paymentKind === "toss") {
      if (flag(env.PAYMENT_RECOVERY_SCHEDULED, "PAYMENT_RECOVERY_SCHEDULED", violations) !== true)
        violations.push("webhooks disabled: PAYMENT_RECOVERY_SCHEDULED=true is required (recovery worker + alerts)");
      if (flag(env.PAYMENT_RECONCILIATION_SCHEDULED, "PAYMENT_RECONCILIATION_SCHEDULED", violations) !== true)
        violations.push("webhooks disabled: PAYMENT_RECONCILIATION_SCHEDULED=true is required (reconciliation + alerts)");
    }
    return { config: { enabled: false, signing: null }, violations };
  }
  if (paymentKind !== "toss") violations.push("PAYMENT_WEBHOOK_ENABLED=true needs PAYMENT_PROVIDER=toss");
  const key = env.TOSS_SECURITY_KEY?.trim() ?? "";
  if (!/^[\x21-\x7e]{16,256}$/.test(key)) violations.push("PAYMENT_WEBHOOK_ENABLED=true requires TOSS_SECURITY_KEY");
  const mid = env.TOSS_SECURITY_KEY_MID?.trim() ?? "";
  const expected = parseExpectedMerchantIds(env.TOSS_EXPECTED_MIDS).ids;
  if (mid === "") violations.push("PAYMENT_WEBHOOK_ENABLED=true requires TOSS_SECURITY_KEY_MID");
  else if (!expected.includes(mid)) violations.push("TOSS_SECURITY_KEY_MID must be one of TOSS_EXPECTED_MIDS (a key of another MID is never used)");
  if (violations.length > 0) return { config: { enabled: false, signing: null }, violations };
  return { config: { enabled: true, signing: { securityKey: key, merchantId: mid } }, violations };
}

/** Disabled → a webhook can never change payment / order state. */
export function webhookMayChangeState(c: WebhookOperation): boolean {
  return c.enabled && c.signing !== null;
}

export const WEBHOOK_MAX_SKEW_MS = 5 * 60_000;

export type SignatureCheck = { ok: true } | { ok: false; reason: "missing_header" | "bad_time" | "stale" | "malformed" | "mismatch" };

/**
 * Toss webhook signature (reference "웹훅 이벤트"): HMAC-SHA256 of `{raw body}:{tosspayments-webhook-transmission-time}`
 * with the security key equals the base64 value after `v1:` of ANY of the comma-separated signatures. A missing
 * header is a failure (no unsigned path). Transmission time more than 5 minutes from now is refused (replay).
 */
export function verifyTossWebhookSignature(input: { rawBody: string; transmissionTime: string | null; signatureHeader: string | null; securityKey: string; now: Date }): SignatureCheck {
  if (!input.transmissionTime || !input.signatureHeader) return { ok: false, reason: "missing_header" };
  const t = Date.parse(input.transmissionTime);
  if (Number.isNaN(t)) return { ok: false, reason: "bad_time" };
  if (Math.abs(input.now.getTime() - t) > WEBHOOK_MAX_SKEW_MS) return { ok: false, reason: "stale" };
  const expected = createHmac("sha256", input.securityKey).update(`${input.rawBody}:${input.transmissionTime}`, "utf8").digest();
  const parts = input.signatureHeader.split(",").map((s) => s.trim()).filter((s) => s.startsWith("v1:"));
  if (parts.length === 0) return { ok: false, reason: "malformed" };
  for (const p of parts) {
    const b = Buffer.from(p.slice(3), "base64");
    if (b.length === expected.length && timingSafeEqual(b, expected)) return { ok: true };
  }
  return { ok: false, reason: "mismatch" };
}
