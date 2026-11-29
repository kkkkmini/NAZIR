/**
 * GET /api/v1/internal/jobs/payment-recovery — scheduled Recovery Worker run (Vercel Cron issues GET). Internal only:
 * `Authorization: Bearer <CRON_SECRET>` (../jobs/cron-auth.ts), otherwise 401; without a configured secret 503 and the
 * job does not run. Response: the run summary (counts only), `no-store`. A failed run answers 500 and logs an alert.
 */
import { checkCronAuthorization } from "../jobs/cron-auth";
import { runRecoveryBatch, type RecoveryDeps } from "./recovery";

export interface RecoveryJobDeps {
  cronSecret: () => string | undefined;
  recovery: () => RecoveryDeps;
}

const NO_STORE = { "Cache-Control": "no-store" };

export async function handlePaymentRecoveryJob(request: Request, deps: RecoveryJobDeps): Promise<Response> {
  const auth = checkCronAuthorization(request.headers, deps.cronSecret());
  if (!auth.ok) {
    if (auth.status === 503) console.error("[payment-recovery] CRON_SECRET is not configured (or too short): job not run");
    return Response.json({ error: { code: auth.code, message: auth.status === 401 ? "unauthorized" : "job unavailable", details: {} } }, { status: auth.status, headers: NO_STORE });
  }
  try {
    return Response.json(await runRecoveryBatch(deps.recovery()), { status: 200, headers: NO_STORE });
  } catch (e) {
    console.error("[ALERT][payment-recovery] run failed:", e instanceof Error ? e.name : typeof e);
    return Response.json({ error: { code: "INTERNAL_ERROR", message: "job failed", details: {} } }, { status: 500, headers: NO_STORE });
  }
}
