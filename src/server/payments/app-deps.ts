import "server-only";
import { getRuntimeConfig } from "../config/server-config";
import { ConfigError } from "../config/runtime-config";
import { getSecurityConfig } from "../identity/app-deps";
import { bookingTxDeps } from "../booking/app-deps";
import { nazir } from "@/content/nazir";
import { parsePaymentMethodConfig, type PaymentMethodConfig } from "./method-config";
import type { StartRouteDeps } from "./start-route";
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
    return {
      tx: bookingTxDeps(),
      methods: getPaymentMethodConfig(),
      provider: toss ? "TOSS" : "MOCK",
      clientKey: toss ? toss.clientKey : "mock_client_key",
      appOrigin: getSecurityConfig().appOrigin,
      orderName: (n: number) => `뮤지컬 〈${nazir.title}〉 ${n}매`,
    };
  },
};

let provider: PaymentProvider | null = null;

/**
 * The provider of this process. Toss: the configured 결제창형 secret key (server only). Mock (local/test only — the Mock
 * constructor refuses any other environment): one in-memory instance per process, so its ledger survives requests.
 */
export function getPaymentProvider(): PaymentProvider {
  if (provider) return provider;
  const rc = getRuntimeConfig();
  provider = rc.payment.kind === "toss" && rc.payment.toss ? new TossPaymentProvider({ secretKey: rc.payment.toss.secretKey }) : new MockPaymentProvider(rc.runtimeEnv, getAppClock());
  return provider;
}

/** H2 merchant-id allowlist: TOSS_EXPECTED_MIDS for Toss (required in staging/production), the Mock's fixed id otherwise. */
function expectedMerchantIds(): string[] {
  const rc = getRuntimeConfig();
  return rc.payment.kind === "toss" && rc.payment.toss ? [...rc.payment.toss.expectedMerchantIds] : [MOCK_MERCHANT_ID];
}

/** Wiring of /payments/return/{provider}/success|fail. */
export const returnAppDeps: ReturnRouteDeps = {
  appOrigin: () => getSecurityConfig().appOrigin,
  provider: () => (getRuntimeConfig().payment.kind === "toss" ? "TOSS" : "MOCK"),
  flow: () => ({ tx: bookingTxDeps(), provider: getPaymentProvider(), policy: { expectedMerchantIds: expectedMerchantIds() } }),
};

/** Wiring of GET /api/v1/orders/{orderId}/payments/{paymentId}. */
export const statusAppDeps: StatusRouteDeps = { tx: bookingTxDeps };
