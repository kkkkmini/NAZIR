import {connection} from "next/server";
import {trackedJob} from "@/server/jobs/monitoring-app";
import {handleManualPreviewSchedule} from "@/server/jobs/manual-preview-schedule";
import {handleExpireOrdersJob} from "@/server/booking/expiry-job-route";
import {expiryJobAppDeps} from "@/server/booking/expiry-job-app-deps";
import {handleOutboxJob} from "@/server/outbox/operations";
import {operationalAppDeps} from "@/server/outbox/operational-app-deps";
export const maxDuration=60;
export async function GET(request:Request){
 await connection();
 return handleManualPreviewSchedule(request,process.env,()=>trackedJob(request,"expire-orders",()=>handleExpireOrdersJob(request,expiryJobAppDeps)),()=>trackedJob(request,"deliver-outbox",()=>handleOutboxJob(request,"outbox",operationalAppDeps)));
}
