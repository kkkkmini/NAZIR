import {withOperationalBackup} from "@/server/outbox/operational-backup-after";
import { connection } from 'next/server';
import { handleAdminRecovery } from '@/server/admin/recovery-route';
import { adminRecoveryDeps } from '@/server/admin/recovery-app-deps';
export const maxDuration=60;
export async function POST(request:Request,context:{params:Promise<{id:string}>}){
  await connection();
  const {id}=await context.params;
  return withOperationalBackup(handleAdminRecovery(request,adminRecoveryDeps(request),id,'refund-pg-executed'));
}
