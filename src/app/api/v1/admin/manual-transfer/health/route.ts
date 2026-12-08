import {connection} from "next/server";
import {transferAdminDeps} from "@/server/admin/manual-transfer-app-deps";
import {handleManualHealth} from "@/server/admin/manual-transfer-route";
export async function GET(request:Request){await connection();return handleManualHealth(request,transferAdminDeps(request));}
