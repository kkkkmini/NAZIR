import {withOperationalBackup} from "@/server/outbox/operational-backup-after";
import {connection} from "next/server";
import {transferAdminDeps} from "@/server/admin/manual-transfer-app-deps";
import {handleExceptionReturn} from "@/server/admin/manual-transfer-route";
export const maxDuration=60;
export async function POST(request:Request){await connection();return withOperationalBackup(handleExceptionReturn(request,transferAdminDeps(request)));}
