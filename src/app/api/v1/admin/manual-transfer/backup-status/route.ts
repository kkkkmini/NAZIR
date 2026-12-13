import {connection} from "next/server";
import {transferAdminDeps} from "@/server/admin/manual-transfer-app-deps";
import {handleBackupStatus} from "@/server/admin/backup-status";
export async function GET(request:Request){await connection();return handleBackupStatus(request,transferAdminDeps(request));}
