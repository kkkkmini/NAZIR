import { connection } from 'next/server';
import { handleRefundVerify } from '@/server/admin/refund-verify-route';
import { adminRecoveryDeps } from '@/server/admin/recovery-app-deps';
export async function POST(request:Request,context:{params:Promise<{id:string}>}){
  await connection();
  const {id}=await context.params;
  // No approved cancellation adapter yet. Never derive a provider observation from client data.
  return handleRefundVerify(request,{...adminRecoveryDeps(request),provider:null},id);
}
