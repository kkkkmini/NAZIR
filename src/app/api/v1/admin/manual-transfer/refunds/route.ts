import {withOperationalBackup} from "@/server/outbox/operational-backup-after";
import {connection} from "next/server";
import {transferAdminDeps} from "@/server/admin/manual-transfer-app-deps";
import {handleManualRefund} from "@/server/admin/manual-transfer-refund-route";
export async function GET(request:Request){await connection();return handleManualRefund(request,transferAdminDeps(request));}
export const maxDuration=60;
export async function POST(request:Request){await connection();return withOperationalBackup(handleManualRefund(request,transferAdminDeps(request)));}
