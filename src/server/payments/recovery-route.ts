/**
 * GET /api/v1/internal/jobs/recover-payments — UNKNOWN recovery run (Step 6 unit 6). Internal only, same rule as the
 * Step 5 expiry job: `Authorization: Bearer <CRON_SECRET>` (../jobs/cron-auth.ts), otherwise 401; without a usable
 * secret 503 and nothing runs. Response: the run summary (counts and fixed reason tokens only), `no-store`.
 * Safe to call repeatedly and concurrently (claims use SKIP LOCKED + a lease). The schedule that calls it is NOT
 * configured here (Q-038, vercel.json untouched).
 */
import { checkCronAuthorization } from "../jobs/cron-auth";
import { runPaymentRecovery, type RecoveryDeps } from "./recovery";

export interface RecoveryJobDeps {
  cronSecret: () => string | undefined;
  recovery: () => RecoveryDeps;
}

const NO_STORE = { "Cache-Control": "no-store" };

export async function handleRecoverPaymentsJob(request: Request, deps: RecoveryJobDeps): Promise<Response> {
  const auth = checkCronAuthorization(request.headers, deps.cronSecret());
  if (!auth.ok) {
    if (auth.status === 503) console.error("[payment-recovery-job] CRON_SECRET is not configured (or too short): job not run");
    return Response.json({ error: { code: auth.code, message: auth.status === 401 ? "unauthorized" : "job unavailable", details: {} } }, { status: auth.status, headers: NO_STORE });
  }
  try {
    return Response.json(await runPaymentRecovery(deps.recovery()), { status: 200, headers: NO_STORE });
  } catch (e) {
    console.error("[payment-recovery-job] run failed:", e instanceof Error ? e.name : typeof e);
    return Response.json({ error: { code: "INTERNAL_ERROR", message: "job failed", details: {} } }, { status: 500, headers: NO_STORE });
  }
}
