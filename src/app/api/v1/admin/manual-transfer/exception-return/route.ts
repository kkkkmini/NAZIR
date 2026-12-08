import {connection} from "next/server";
import {transferAdminDeps} from "@/server/admin/manual-transfer-app-deps";
import {handleExceptionReturn} from "@/server/admin/manual-transfer-route";
export async function POST(request:Request){await connection();return handleExceptionReturn(request,transferAdminDeps(request));}
