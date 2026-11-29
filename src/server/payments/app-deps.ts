import "server-only";
import { getRuntimeConfig } from "../config/server-config";
import { ConfigError } from "../config/runtime-config";
import { getSecurityConfig } from "../identity/app-deps";
import { bookingTxDeps } from "../booking/app-deps";
import { nazir } from "@/content/nazir";
import { parsePaymentMethodConfig, type PaymentMethodConfig } from "./method-config";
import type { StartRouteDeps } from "./start-route";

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
