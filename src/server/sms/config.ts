import { protectedPhase1QaAllowed } from "../config/phase1-protected-qa";
import { manualTransferPreviewAllowed } from "../config/manual-transfer-preview";

type Env = Record<string, string | undefined>;
export type SmsConfig = {
  mode: "mock" | "live"; since: string; dailyLimit: number; from: string;
  apiKey?: string; apiSecret?: string;
};
export function smsConfig(env: Env): SmsConfig | null {
  if (env.NAZIR_SMS_ENABLED !== "true") return null;
  const mode = env.NAZIR_SMS_MODE;
  const since = env.NAZIR_SMS_START_AT ?? "";
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/.test(since) || !Number.isFinite(Date.parse(since))) return null;
  const rawLimit = env.NAZIR_SMS_DAILY_LIMIT ?? "50";
  const dailyLimit = Number(rawLimit);
  if (!/^\d{1,3}$/.test(rawLimit) || !Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 500) return null;
  if (mode === "mock" && manualTransferPreviewAllowed(env)) return { mode, since, dailyLimit, from: "01000000000" };
  // A separate explicit approval is required for the provider's external retention and real sends.
  if (mode !== "live" || !protectedPhase1QaAllowed(env) || env.NAZIR_SMS_PROVIDER_RETENTION_APPROVED !== "true") return null;
  const from = env.SOLAPI_SENDER_NUMBER?.replace(/-/g, "") ?? "";
  const apiKey = env.SOLAPI_API_KEY?.trim(), apiSecret = env.SOLAPI_API_SECRET?.trim();
  if (!/^0\d{8,10}$/.test(from) || !apiKey || !/^[A-Za-z0-9_-]{8,128}$/.test(apiKey) || !apiSecret || apiSecret.length < 8) return null;
  return { mode, since, dailyLimit, from, apiKey, apiSecret };
}
