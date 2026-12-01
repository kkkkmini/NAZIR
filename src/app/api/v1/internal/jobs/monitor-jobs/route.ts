import {connection} from "next/server";
import {handleMonitorJobs} from "@/server/jobs/monitoring-app";
export const maxDuration=60;
export async function GET(request:Request){
  await connection();
  return handleMonitorJobs(request);
}
