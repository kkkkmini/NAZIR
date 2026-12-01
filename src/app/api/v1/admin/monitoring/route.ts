import {connection} from "next/server";
import {adminReadDeps} from "@/server/admin/read-app-deps";
import {handleMonitoringRead} from "@/server/admin/monitoring-route";
export async function GET(request:Request){
 await connection();
 return handleMonitoringRead(request,adminReadDeps(request));
}
