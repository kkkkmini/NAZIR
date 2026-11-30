import "server-only";
import { getRuntimeConfig, mockControlAllowed } from "../config/server-config";
import type { MockCheckoutDeps } from "./mock-checkout";
import type { RecoveryJobDeps } from "./recovery-route";
import { ConfigError } from "../config/runtime-config";
import { getSecurityConfig } from "../identity/app-deps";
import { bookingTxDeps } from "../booking/app-deps";
import { nazir } from "@/content/nazir";
import type { StartPaymentDeps } from "./start-payment";
import { parsePaymentMethodConfig, type PaymentMethodConfig } from "./method-config";
import { RateLimitConfigUnavailable, type StartRouteDeps } from "./start-route";
import { getRateLimit } from "../rate-limit/app-deps";
import type { ReturnRouteDeps } from "./return-route";
import type { StatusRouteDeps } from "./status-route";
import { getAppClock } from "../db/app-clock";
import { MOCK_MERCHANT_ID, MockPaymentProvider } from "./providers/mock";
import { TossPaymentProvider } from "./providers/toss";
import type { PaymentProvider } from "./providers/types";

let cached: PaymentMethodConfig | null = null;

/** The single payment-method configuration of this process (validated like the startup guard; fail-closed). */
export function getPaymentMethodConfig(): PaymentMethodConfig {
  if (cached) return cached;
  const rc = getRuntimeConfig();
  const { config, violations } = parsePaymentMethodConfig(process.env, rc.runtimeEnv, rc.payment.kind);
  if (violations.length > 0) throw new ConfigError(violations);
  cached = config;
  return config;
}

/** Wiring of POST /api/v1/orders/{orderId}/payments, resolved per request. */
export const startAppDeps: StartRouteDeps = {
  security: getSecurityConfig,
  start: () => {
    const rc = getRuntimeConfig();
    const toss = rc.payment.kind === "toss" ? rc.payment.toss : null;
    let rateLimit: StartPaymentDeps["rateLimit"];
    try {
      const { config } = getRateLimit();
      rateLimit = { keys: config.keys, policies: config.policies };
    } catch {
      throw new RateLimitConfigUnavailable();
    }
    return {
      rateLimit,
      tx: bookingTxDeps(),
      methods: getPaymentMethodConfig(),
      provider: toss ? "TOSS" : "MOCK",
      clientKey: toss ? toss.clientKey : "mock_client_key",
      appOrigin: getSecurityConfig().appOrigin,
      orderName: (n: number) => `뮤지컬 〈${nazir.title}〉 ${n}매`,
    };
  },
};

/** One provider per process, shared across route bundles (Next may load app-deps once per route): the Mock's
 * in-memory ledger must be the same object for the mock checkout route and the return route. */
const PROVIDER_SLOT = Symbol.for("nazir.payments.provider");
type Slot = { [PROVIDER_SLOT]?: PaymentProvider };

/**
 * The provider of this process. Toss: the configured 결제창형 secret key (server only). Mock (local/test only — the Mock
 * constructor refuses any other environment): one in-memory instance per process, so its ledger survives requests.
 */
export function getPaymentProvider(): PaymentProvider {
  const g = globalThis as Slot;
  const existing = g[PROVIDER_SLOT];
  if (existing) return existing;
  const rc = getRuntimeConfig();
  const provider = rc.payment.kind === "toss" && rc.payment.toss ? new TossPaymentProvider({ secretKey: rc.payment.toss.secretKey }) : new MockPaymentProvider(rc.runtimeEnv, getAppClock());
  g[PROVIDER_SLOT] = provider;
  return provider;
}

/** H2 merchant-id allowlist: TOSS_EXPECTED_MIDS for Toss (required in staging/production), the Mock's fixed id otherwise. */
function expectedMerchantIds(): string[] {
  const rc = getRuntimeConfig();
  return rc.payment.kind === "toss" && rc.payment.toss ? [...rc.payment.toss.expectedMerchantIds] : [MOCK_MERCHANT_ID];
}

/**
 * PAYMENT_RETURN_NONCE_REQUIRED: "true" | "false" (unset = false until SBX-10). Any other value fails the return request
 * closed (ConfigError → generic invalid page; nothing written) — it is not a startup condition.
 */
export function returnNonceRequired(): boolean {
  const v = process.env.PAYMENT_RETURN_NONCE_REQUIRED?.trim();
  if (v === undefined || v === "" || v === "false") return false;
  if (v === "true") return true;
  throw new ConfigError(['PAYMENT_RETURN_NONCE_REQUIRED must be "true" or "false"']);
}

/** Wiring of /payments/return/{provider}/success|fail. */
export const returnAppDeps: ReturnRouteDeps = {
  appOrigin: () => getSecurityConfig().appOrigin,
  provider: () => (getRuntimeConfig().payment.kind === "toss" ? "TOSS" : "MOCK"),
  flow: () => ({ tx: bookingTxDeps(), provider: getPaymentProvider(), policy: { expectedMerchantIds: expectedMerchantIds() }, nonceRequired: returnNonceRequired() }),
};

/** Wiring of GET /api/v1/orders/{orderId}/payments/{paymentId}. */
export const statusAppDeps: StatusRouteDeps = { tx: bookingTxDeps };

/** Wiring of POST /api/v1/mock/payments/checkout — local/test + Mock provider only (404 everywhere else). */
export const mockCheckoutAppDeps: MockCheckoutDeps = {
  enabled: () => mockControlAllowed() && getRuntimeConfig().payment.kind === "mock",
  appOrigin: () => getSecurityConfig().appOrigin,
  tx: bookingTxDeps,
  mock: () => {
    const p = getPaymentProvider();
    if (!(p instanceof MockPaymentProvider)) throw new Error("mock checkout: the payment provider is not the Mock");
    return p;
  },
};

/** Wiring of GET /api/v1/internal/jobs/payment-recovery. */
export const recoveryJobAppDeps: RecoveryJobDeps = {
  cronSecret: () => process.env.CRON_SECRET,
  recovery: () => ({ tx: bookingTxDeps(), provider: getPaymentProvider(), policy: { expectedMerchantIds: expectedMerchantIds() } }),
};
