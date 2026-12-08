import {connection} from "next/server";
import {transferAdminDeps} from "@/server/admin/manual-transfer-app-deps";
import {handleManualSales} from "@/server/admin/manual-transfer-route";
export async function GET(request:Request){await connection();return handleManualSales(request,transferAdminDeps(request));}
export async function POST(request:Request){await connection();return handleManualSales(request,transferAdminDeps(request));}
