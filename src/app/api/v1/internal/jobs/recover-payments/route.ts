import {trackedJob} from "@/server/jobs/monitoring-app";
import { connection } from "next/server";
import { recoveryJobAppDeps } from "@/server/payments/payment-app-deps";
import { handleRecoverPaymentsJob } from "@/server/payments/recovery-route";

/** UNKNOWN payment recovery run (internal; Bearer CRON_SECRET). Request time only, never cached. */
export const maxDuration = 60;

export async function GET(request: Request) {
  await connection();
  return trackedJob(request,"recover-payments",()=>handleRecoverPaymentsJob(request,recoveryJobAppDeps));
}
