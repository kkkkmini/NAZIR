/** Internal only: selected excess cancellation -> fresh provider observation -> atomic settlement.
 * Ordinary seat refunds remain blocked until onsite evidence policy is implemented.
 * No HTTP or live provider wiring; no external request inside a transaction.
 */
import type { SqlExecutor } from '../db/sql';
import { AppError } from '../lib/errors';
import { UUID } from './queries';
import { requireAdminInTx } from './session-store';
import type { RefundLookupDeps } from './refund-lookup';
import type { CancelObservation } from './refund-verification';
import { completeVerifiedRefund } from './settlement';
import { appendSettlementEvent } from '../outbox/settlement-event';

interface Target { order_status:string; payment_id:string; refund_type:string; status:string; provider:string; provider_refund_id:string|null; pg_executed_by_admin_id:string|null; total_amount:string; payment_provider:string; payment_status:string; payment_key:string|null; merchant_ref:string }
async function read(tx:SqlExecutor,id:string){
  return (await tx<Target>(`SELECT o.status AS order_status,r.payment_id,r.refund_type,r.status,r.provider,r.provider_refund_id,r.pg_executed_by_admin_id,r.total_amount::text,p.provider AS payment_provider,p.status AS payment_status,p.provider_payment_id AS payment_key,p.merchant_payment_ref AS merchant_ref FROM refunds r JOIN payments p ON p.id=r.payment_id AND p.order_id=r.order_id JOIN orders o ON o.id=r.order_id WHERE r.id=$1::uuid`,[id]))[0];
}
export async function verifyAndSettleExcessRefund(deps:RefundLookupDeps,sessionToken:string|null,refundId:string){return verifyAndSettleRefund(deps,sessionToken,refundId,'PAYMENT_EXCESS');}
/** Ordinary seat path is separately gated; always return inventory BLOCKED. */
export async function verifyAndSettleSeatRefund(deps:RefundLookupDeps,sessionToken:string|null,refundId:string){return verifyAndSettleRefund(deps,sessionToken,refundId,'SEAT');}
async function verifyAndSettleRefund(deps:RefundLookupDeps,sessionToken:string|null,refundId:string,refundType:'SEAT'|'PAYMENT_EXCESS'){
  if(!UUID.test(refundId))throw new AppError('VALIDATION_FAILED','환불 식별자가 올바르지 않습니다.');
  refundId=refundId.toLowerCase();
  const before=await deps.tx(async tx=>{
    const admin=await requireAdminInTx(tx,sessionToken,'REFUND_VERIFY',deps.allowPasswordOnly,refundType==='SEAT');
    return admin?{admin,target:await read(tx,refundId)}:null;
  });
  if(!before)return {kind:'UNAUTHORIZED' as const};
  const t=before.target;
  if(!t||t.refund_type!==refundType||!['VERIFYING','COMPLETED'].includes(t.status)||t.payment_status!=='SUCCEEDED'||t.provider!==t.payment_provider||!t.payment_key||!t.provider_refund_id||!t.pg_executed_by_admin_id)return {kind:'PENDING' as const,reason:refundType==='SEAT'?'SEAT_REFUND_NOT_READY':'EXCESS_REFUND_NOT_READY'};
  // Completed is authoritative DB state; replay is a read, never a new settlement or PG lookup.
  if(t.status==='COMPLETED')return {kind:'SETTLED' as const,id:refundId,status:'COMPLETED' as const,changed:false,orderStatus:t.order_status,releasedSeats:0};
  if(!deps.provider||deps.provider.provider!==t.payment_provider)return {kind:'PENDING' as const,reason:'PROVIDER_UNAVAILABLE'};
  let obs:CancelObservation;
  try{obs=await deps.provider.lookup({paymentKey:t.payment_key,merchantRef:t.merchant_ref});}
  catch{return {kind:'PENDING' as const,reason:'PROVIDER_UNAVAILABLE'};}
  if(obs.kind!=='OBSERVED')return {kind:'PENDING' as const,reason:'PROVIDER_UNAVAILABLE'};
  const expected={paymentId:t.payment_id,cancelId:t.provider_refund_id,totalAmount:t.total_amount,executedBy:t.pg_executed_by_admin_id,refundType};
  return deps.tx(async tx=>{
    const admin=await requireAdminInTx(tx,sessionToken,'REFUND_VERIFY',deps.allowPasswordOnly,refundType==='SEAT');
    if(!admin||admin.id!==before.admin.id||admin.sessionId!==before.admin.sessionId)return {kind:'UNAUTHORIZED' as const};
    const result=await completeVerifiedRefund(tx,refundId,admin.id,obs,'BLOCKED',appendSettlementEvent,expected);
    return {kind:'SETTLED' as const,...result};
  });
}
