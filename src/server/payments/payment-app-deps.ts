import "server-only";
import { getRuntimeConfig } from "../config/server-config";
import { getSecurityConfig } from "../identity/app-deps";
import { bookingTxDeps } from "../booking/app-deps";
import type { StartPaymentDeps } from "./start-payment";
import type { StartPaymentRouteDeps } from "./start-payment-route";
import type { ReturnRouteDeps } from "./return-route";

/** Application wiring of the payment start API, resolved per request (fail closed: invalid config throws). */
export function startPaymentDeps(): StartPaymentDeps {
  const rc = getRuntimeConfig();
  const security = getSecurityConfig();
  return {
    tx: bookingTxDeps(),
    provider: rc.payment.kind,
    clientKey: rc.payment.kind === "toss" ? (rc.payment.toss?.clientKey ?? null) : null,
    variantKey: rc.payment.kind === "toss" ? (rc.payment.toss?.variantKey ?? null) : null,
    methods: rc.payment.methods,
    appOrigin: security.appOrigin,
  };
}

export const startPaymentAppDeps: StartPaymentRouteDeps = { security: getSecurityConfig, payment: startPaymentDeps };

export const returnAppDeps: ReturnRouteDeps = { appOrigin: () => getSecurityConfig().appOrigin, tx: bookingTxDeps };
