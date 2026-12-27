import "server-only";
import { MARKETING_RETENTION_END } from "@/shared/marketing";
/** Explicit launch switch: enable only after the operator confirms overseas processing disclosures. */
export function marketingEnabled() {
  return process.env.NAZIR_MARKETING_ENABLED === "true" && Date.now() < Date.parse(MARKETING_RETENTION_END);
}
