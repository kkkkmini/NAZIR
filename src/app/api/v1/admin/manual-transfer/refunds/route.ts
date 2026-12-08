import {connection} from "next/server";
import {transferAdminDeps} from "@/server/admin/manual-transfer-app-deps";
import {handleManualRefund} from "@/server/admin/manual-transfer-refund-route";
export async function GET(request:Request){await connection();return handleManualRefund(request,transferAdminDeps(request));}
export async function POST(request:Request){await connection();return handleManualRefund(request,transferAdminDeps(request));}
