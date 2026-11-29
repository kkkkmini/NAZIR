/**
 * Runtime configuration and provider stage guard.
 *
 * Implements ARCHITECTURE.md §6.5 (A-024, D-013):
 * - Missing or unknown NAZIR_RUNTIME_ENV is treated as `production` (fail-closed).
 * - Production may only run LIVE providers (Toss live keys, NICE operating client).
 * - Mock providers (payment and identity) are allowed only in local/test (A-024).
 *   Staging and production reject them; production rejection is absolute (D-013).
 * - Toss live keys are allowed only in production.
 * - Toss keys are the 결제창형 (payment window, SDK V2 widgets) pair test_gck/test_gsk or live_gck/live_gsk (D-010 as
 *   changed 2026-11-27). API individual integration keys (ck/sk) are rejected: they belong to another product.
 * - Production Toss payments stay fail-closed until E-012 (webhook signature key for 결제창형 MIDs) is verified — a
 *   separate question from the keys above (Unit 3d). TOSS_SECURITY_KEY is still required in production.
 *
 * This module is pure (no I/O) so it can be unit-tested and reused by the
 * startup hook (src/instrumentation.ts) and the `check:config` script.
 */

export const RUNTIME_ENVS = ["local", "test", "staging", "production"] as const;
export type RuntimeEnv = (typeof RUNTIME_ENVS)[number];

export type PaymentProviderKind = "mock" | "toss";
export type IdentityProviderKind = "mock" | "nice";
export type ProviderStage = "MOCK" | "SANDBOX" | "LIVE";

export interface TossConfig {
  clientKey: string;
  secretKey: string;
  securityKey: string | null;
  keyMode: "test" | "live";
  /**
   * TOSS_EXPECTED_MIDS (H2, user decision 2026-11-28): the Toss merchant ids (`mId`) an approval may carry for this
   * environment. A normal sale requires an exact match; empty = nothing can be sold (fail-closed). Required (non-empty)
   * in staging/production. Values come only from configuration, never from code.
   */
  expectedMerchantIds: string[];
}

export interface NiceConfig {
  clientId: string;
  clientSecret: string;
}

export interface RuntimeConfig {
  runtimeEnv: RuntimeEnv;
  /** true when NAZIR_RUNTIME_ENV was missing/unknown and production was assumed */
  runtimeEnvAssumed: boolean;
  payment: { kind: PaymentProviderKind; stage: ProviderStage; toss: TossConfig | null };
  identity: { kind: IdentityProviderKind; stage: ProviderStage; nice: NiceConfig | null };
  mockControlRoutesEnabled: boolean;
}

export class ConfigError extends Error {
  readonly violations: string[];
  constructor(violations: string[]) {
    super(
      `NAZIR configuration rejected (${violations.length} violation(s)):\n- ` +
        violations.join("\n- "),
    );
    this.name = "ConfigError";
    this.violations = violations;
  }
}

type Env = Record<string, string | undefined>;

function read(env: Env, name: string): string | undefined {
  const v = env[name];
  if (v === undefined) return undefined;
  const t = v.trim();
  return t === "" ? undefined : t;
}

export function resolveRuntimeEnv(env: Env): { runtimeEnv: RuntimeEnv; assumed: boolean } {
  const raw = read(env, "NAZIR_RUNTIME_ENV");
  if (raw && (RUNTIME_ENVS as readonly string[]).includes(raw)) {
    return { runtimeEnv: raw as RuntimeEnv, assumed: false };
  }
  return { runtimeEnv: "production", assumed: true };
}

/** 결제창형 (payment window) keys — D-010 (2026-11-27): client gck / secret gsk, same test|live prefix. */
const TOSS_CLIENT_KEY = /^(test|live)_gck_[A-Za-z0-9_]+$/;
const TOSS_SECRET_KEY = /^(test|live)_gsk_[A-Za-z0-9_]+$/;
/** API individual integration keys: not used with the payment window flow (D-010). */
const TOSS_API_KEY = /^(test|live)_(ck|sk)_/;

/**
 * E-012: whether the webhook signature key for 결제창형 MIDs has been verified. Until it is, production Toss payments
 * are refused at startup (no unsigned-webhook fallback exists). Changing this is a decision, not a configuration.
 */
export const E012_WEBHOOK_SIGNATURE_VERIFIED = false;

/** Same shape the Toss mapper accepts for a reported `mId` (src/server/payments/providers/toss-mapping.ts). */
const MERCHANT_ID = /^[A-Za-z0-9_.-]{1,64}$/;

/**
 * Parses a comma-separated merchant-id allowlist. Entries are trimmed; an empty entry, an invalid format or a duplicate
 * is a violation (the message never echoes the value). Unset / blank → [].
 */
export function parseExpectedMerchantIds(raw: string | undefined, name = "TOSS_EXPECTED_MIDS"): { ids: string[]; violations: string[] } {
  if (raw === undefined || raw.trim() === "") return { ids: [], violations: [] };
  const violations: string[] = [];
  const ids: string[] = [];
  raw.split(",").forEach((part, i) => {
    const v = part.trim();
    if (v === "") violations.push(`${name} entry ${i + 1} is empty`);
    else if (!MERCHANT_ID.test(v)) violations.push(`${name} entry ${i + 1} has an invalid format (1-64 of A-Z a-z 0-9 _ . -)`);
    else if (ids.includes(v)) violations.push(`${name} entry ${i + 1} is a duplicate`);
    else ids.push(v);
  });
  return { ids: violations.length > 0 ? [] : ids, violations };
}

function parseToss(env: Env, runtimeEnv: RuntimeEnv, violations: string[]): TossConfig | null {
  const clientKey = read(env, "TOSS_CLIENT_KEY");
  const secretKey = read(env, "TOSS_SECRET_KEY");
  const securityKey = read(env, "TOSS_SECURITY_KEY") ?? null;

  if (!clientKey || !secretKey) {
    violations.push("PAYMENT_PROVIDER=toss requires TOSS_CLIENT_KEY and TOSS_SECRET_KEY");
    return null;
  }
  if (TOSS_API_KEY.test(clientKey) || TOSS_API_KEY.test(secretKey)) {
    violations.push(
      "Toss API individual integration keys (ck/sk) are not allowed: D-010 uses the payment window (결제창형) keys gck/gsk",
    );
    return null;
  }
  const c = TOSS_CLIENT_KEY.exec(clientKey);
  const s = TOSS_SECRET_KEY.exec(secretKey);
  if (!c || !s) {
    violations.push("TOSS_CLIENT_KEY/TOSS_SECRET_KEY must look like test_gck_…/test_gsk_… or live_gck_…/live_gsk_…");
    return null;
  }
  if (c[1] !== s[1]) {
    violations.push("TOSS_CLIENT_KEY and TOSS_SECRET_KEY must be the same key set (both test_ or both live_)");
    return null;
  }
  const keyMode = c[1] as "test" | "live";

  if (runtimeEnv === "production" && keyMode !== "live") {
    violations.push("production requires Toss live_ keys");
  }
  if (runtimeEnv !== "production" && keyMode === "live") {
    violations.push(`Toss live_ keys are only allowed in production (current: ${runtimeEnv})`);
  }
  if (runtimeEnv === "production" && !securityKey) {
    violations.push("production requires TOSS_SECURITY_KEY (webhook signature verification)");
  }
  if (runtimeEnv === "production" && !E012_WEBHOOK_SIGNATURE_VERIFIED) {
    violations.push("production Toss payments are blocked until E-012 (webhook signature key for 결제창형 MIDs) is verified");
  }
  const mids = parseExpectedMerchantIds(env.TOSS_EXPECTED_MIDS);
  violations.push(...mids.violations);
  if (mids.violations.length === 0 && mids.ids.length === 0 && (runtimeEnv === "staging" || runtimeEnv === "production")) {
    violations.push(`${runtimeEnv} requires TOSS_EXPECTED_MIDS (the Toss mId allowlist for approvals, H2)`);
  }
  return { clientKey, secretKey, securityKey, keyMode, expectedMerchantIds: mids.ids };
}

function parseNice(env: Env, runtimeEnv: RuntimeEnv, violations: string[]): NiceConfig | null {
  const clientId = read(env, "NICE_CLIENT_ID");
  const clientSecret = read(env, "NICE_CLIENT_SECRET");
  if (!clientId || !clientSecret) {
    violations.push("IDENTITY_PROVIDER=nice requires NICE_CLIENT_ID and NICE_CLIENT_SECRET");
    return null;
  }
  // NICE does not document a test/live key prefix, so each environment declares the
  // client ids it is allowed to use (ARCHITECTURE.md §6.5 item 4).
  const allowed = (read(env, "NICE_ALLOWED_CLIENT_IDS") ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  if (runtimeEnv === "production" && allowed.length === 0) {
    violations.push("production requires NICE_ALLOWED_CLIENT_IDS");
  }
  if (allowed.length > 0 && !allowed.includes(clientId)) {
    violations.push("NICE_CLIENT_ID is not in NICE_ALLOWED_CLIENT_IDS for this environment");
  }
  return { clientId, clientSecret };
}

function defaultKind<T extends string>(runtimeEnv: RuntimeEnv, mock: T): T | undefined {
  return runtimeEnv === "local" || runtimeEnv === "test" ? mock : undefined;
}

export function loadRuntimeConfig(env: Env = process.env): RuntimeConfig {
  const violations: string[] = [];
  const { runtimeEnv, assumed } = resolveRuntimeEnv(env);

  const paymentRaw = read(env, "PAYMENT_PROVIDER") ?? defaultKind(runtimeEnv, "mock");
  const identityRaw = read(env, "IDENTITY_PROVIDER") ?? defaultKind(runtimeEnv, "mock");

  // ---- payment ----
  let paymentKind: PaymentProviderKind = "mock";
  let toss: TossConfig | null = null;
  if (paymentRaw !== "mock" && paymentRaw !== "toss") {
    violations.push(`PAYMENT_PROVIDER must be "mock" or "toss" (got: ${paymentRaw ?? "unset"})`);
  } else {
    paymentKind = paymentRaw;
    if (paymentKind === "mock" && runtimeEnv !== "local" && runtimeEnv !== "test") {
      violations.push(`Mock payment provider is not allowed in ${runtimeEnv}`);
    }
    if (paymentKind === "toss") toss = parseToss(env, runtimeEnv, violations);
  }

  // ---- identity ----
  let identityKind: IdentityProviderKind = "mock";
  let nice: NiceConfig | null = null;
  if (identityRaw !== "mock" && identityRaw !== "nice") {
    violations.push(`IDENTITY_PROVIDER must be "mock" or "nice" (got: ${identityRaw ?? "unset"})`);
  } else {
    identityKind = identityRaw;
    if (identityKind === "mock" && runtimeEnv === "production") {
      violations.push("Mock identity provider is never allowed in production (D-013)");
    } else if (identityKind === "mock" && runtimeEnv === "staging") {
      violations.push("Mock identity provider is not allowed in staging (A-024)");
    }
    if (identityKind === "nice") nice = parseNice(env, runtimeEnv, violations);
  }

  // When `assumed` is true, production rules above already applied (fail-closed).
  if (violations.length > 0) throw new ConfigError(violations);

  const paymentStage: ProviderStage =
    paymentKind === "mock" ? "MOCK" : toss?.keyMode === "live" ? "LIVE" : "SANDBOX";
  const identityStage: ProviderStage =
    identityKind === "mock" ? "MOCK" : runtimeEnv === "production" ? "LIVE" : "SANDBOX";

  return {
    runtimeEnv,
    runtimeEnvAssumed: assumed,
    payment: { kind: paymentKind, stage: paymentStage, toss },
    identity: { kind: identityKind, stage: identityStage, nice },
    mockControlRoutesEnabled: runtimeEnv === "local" || runtimeEnv === "test",
  };
}

/** Non-secret summary safe to log or expose on a status endpoint. */
export function describeRuntimeConfig(c: RuntimeConfig) {
  return {
    runtimeEnv: c.runtimeEnv,
    runtimeEnvAssumed: c.runtimeEnvAssumed,
    payment: { kind: c.payment.kind, stage: c.payment.stage },
    identity: { kind: c.identity.kind, stage: c.identity.stage },
    mockControlRoutesEnabled: c.mockControlRoutesEnabled,
  };
}
