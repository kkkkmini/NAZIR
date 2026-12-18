import {withOperationalBackup} from "@/server/outbox/operational-backup-after";
import {connection} from "next/server";
import {transferAdminDeps} from "@/server/admin/manual-transfer-app-deps";
import {handleTransferExpiry} from "@/server/admin/manual-transfer-route";
export const maxDuration=60;
export async function POST(request:Request){await connection();return withOperationalBackup(handleTransferExpiry(request,transferAdminDeps(request)));}
