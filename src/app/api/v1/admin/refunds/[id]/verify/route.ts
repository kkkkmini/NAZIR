import {withOperationalBackup} from "@/server/outbox/operational-backup-after";
import { connection } from 'next/server';
import { handleRefundVerify } from '@/server/admin/refund-verify-route';
import { adminRecoveryDeps, adminRefundProvider } from '@/server/admin/recovery-app-deps';
export const maxDuration=60;
export async function POST(request:Request,context:{params:Promise<{id:string}>}){
  await connection();
  const {id}=await context.params;
  const provider = adminRefundProvider();
  return withOperationalBackup(handleRefundVerify(request,{
    ...adminRecoveryDeps(request),
    provider,
    seatSettlementEnabled: provider !== null && process.env.NAZIR_ADMIN_SEAT_REFUND_SETTLEMENT_ENABLED === 'true',
  },id));
}
