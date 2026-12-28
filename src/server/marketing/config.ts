import "server-only";
import { MARKETING_RETENTION_END } from "@/shared/marketing";
/** Explicit launch switch; safe to evaluate during static rendering. */
export function marketingConfigured() { return process.env.NAZIR_MARKETING_ENABLED === "true"; }
/** Request-time deadline guard. Never call during static rendering. */
export function marketingEnabled() { return marketingConfigured() && Date.now() < Date.parse(MARKETING_RETENTION_END); }
