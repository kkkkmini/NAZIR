import "server-only";
import { getSecurityConfig } from "../identity/app-deps";
import { loadKeyring } from "../lib/secrets";
import { bookingTxDeps } from "./app-deps";
import { manualTransferDevEnabled } from "./manual-transfer-customer";
import type { CustomerRefundDeps } from "./customer-refund-route";

export function customerRefundEnabled(env: Record<string, string | undefined>) {
  return env.NAZIR_CUSTOMER_REFUND_ENABLED === "true" && manualTransferDevEnabled(env);
}

export const customerRefundDeps: CustomerRefundDeps = {
  enabled: () => customerRefundEnabled(process.env),
  security: getSecurityConfig,
  tx: bookingTxDeps,
  piiKeys: () => loadKeyring(process.env, "NAZIR_PII_ENC"),
};
