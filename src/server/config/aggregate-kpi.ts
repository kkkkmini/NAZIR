import { protectedPhase1QaAllowed } from "./phase1-protected-qa";
import { MARKETING_RETENTION_END } from "@/shared/marketing";

type Env = Record<string, string | undefined>;

// Only the already-approved release runtime and production DB role may collect.
// No inherited Preview credentials or other branch can enable production writes.
export function aggregateKpiConfigured(env: Env): boolean {
  return env.NAZIR_AGGREGATE_KPI_DISABLED !== "true" && protectedPhase1QaAllowed(env);
}
export function aggregateKpiEnabled(env: Env, now: number): boolean {
  return aggregateKpiConfigured(env) && now < Date.parse(MARKETING_RETENTION_END);
}
