import "server-only";
import { getRuntimeConfig } from "../config/server-config";
import { getSecurityConfig } from "../identity/app-deps";
import { bookingTxDeps } from "../booking/app-deps";
import type { StartPaymentDeps } from "./start-payment";
import type { StartPaymentRouteDeps } from "./start-payment-route";
import type { ReturnRouteDeps } from "./return-route";
import type { ConfirmFlowDeps } from "./confirm-flow";
import { approvalPolicyFor } from "./method-policy";
import { TossPaymentProvider } from "./providers/toss";
import type { RecoveryDeps } from "./recovery";
import { loadRecoveryConfig } from "./recovery-config";
import type { RecoveryJobDeps } from "./recovery-route";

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

/** Toss confirm flow wiring; null unless this environment is configured for Toss (Mock has no browser window). */
export function tossConfirmFlowDeps(): ConfirmFlowDeps | null {
  const rc = getRuntimeConfig();
  if (rc.payment.kind !== "toss" || !rc.payment.toss) return null;
  return {
    tx: bookingTxDeps(),
    provider: new TossPaymentProvider({ secretKey: rc.payment.toss.secretKey, confirmTimeoutMs: rc.payment.toss.confirmTimeoutMs }),
    policy: approvalPolicyFor(rc),
  };
}

export const returnAppDeps: ReturnRouteDeps = { appOrigin: () => getSecurityConfig().appOrigin, tx: bookingTxDeps, flow: tossConfirmFlowDeps };

/** Recovery worker wiring. Toss → the real adapter; any other provider → no PG query (only the Tx3 sweep runs). */
export function recoveryDeps(): RecoveryDeps {
  const rc = getRuntimeConfig();
  const toss = rc.payment.kind === "toss" ? rc.payment.toss : null;
  return {
    tx: bookingTxDeps(),
    provider: toss ? new TossPaymentProvider({ secretKey: toss.secretKey, confirmTimeoutMs: toss.confirmTimeoutMs }) : null,
    policy: approvalPolicyFor(rc),
    config: loadRecoveryConfig(process.env),
  };
}

export const recoveryJobAppDeps: RecoveryJobDeps = { cronSecret: () => process.env.CRON_SECRET, recovery: recoveryDeps };
