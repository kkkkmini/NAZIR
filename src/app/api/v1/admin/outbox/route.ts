import { connection } from 'next/server';
import { handleDeadOutboxRead } from '@/server/admin/outbox-route';
import { adminRecoveryDeps } from '@/server/admin/recovery-app-deps';
export async function GET(request:Request){
  await connection();
  return handleDeadOutboxRead(request,adminRecoveryDeps(request));
}
