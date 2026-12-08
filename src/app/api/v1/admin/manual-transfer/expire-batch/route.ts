import {connection} from "next/server";
import {transferAdminDeps} from "@/server/admin/manual-transfer-app-deps";
import {handleManualExpiryBatch} from "@/server/admin/manual-transfer-route";
export async function POST(request:Request){await connection();return handleManualExpiryBatch(request,transferAdminDeps(request));}
