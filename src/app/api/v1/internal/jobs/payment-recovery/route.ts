import { connection } from "next/server";
import { recoveryJobAppDeps } from "@/server/payments/app-deps";
import { handlePaymentRecoveryJob } from "@/server/payments/recovery-route";

/** Scheduled payment recovery (internal; Bearer CRON_SECRET). Request time only, never cached. */
export async function GET(request: Request) {
  await connection();
  return handlePaymentRecoveryJob(request, recoveryJobAppDeps);
}
