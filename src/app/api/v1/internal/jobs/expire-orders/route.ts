import {withOperationalBackup} from "@/server/outbox/operational-backup-after";
export const maxDuration=60;
import {trackedJob} from "@/server/jobs/monitoring-app";
import { connection } from "next/server";
import { expiryJobAppDeps } from "@/server/booking/expiry-job-app-deps";
import { handleExpireOrdersJob } from "@/server/booking/expiry-job-route";

/** Scheduled hold expiry (internal; Bearer CRON_SECRET). Request time only, never cached. */
export async function GET(request: Request) {
  await connection();
  return withOperationalBackup(trackedJob(request,"expire-orders",()=>handleExpireOrdersJob(request,expiryJobAppDeps)));
}
