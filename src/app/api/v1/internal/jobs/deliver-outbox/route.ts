import {trackedJob} from "@/server/jobs/monitoring-app";
import {connection} from "next/server";
import {handleOutboxJob} from "@/server/outbox/operations";
import {operationalAppDeps} from "@/server/outbox/operational-app-deps";
export const maxDuration=60;
export async function GET(request:Request){
  await connection();
  return trackedJob(request,"deliver-outbox",()=>handleOutboxJob(request,"outbox",operationalAppDeps));
}
