import {withOperationalBackup} from "@/server/outbox/operational-backup-after";
import {connection} from "next/server";
import {transferAdminDeps} from "@/server/admin/manual-transfer-app-deps";
import {handleAmountReview} from "@/server/admin/manual-transfer-route";
export const maxDuration=60;
export async function POST(request:Request){await connection();return withOperationalBackup(handleAmountReview(request,transferAdminDeps(request)));}
