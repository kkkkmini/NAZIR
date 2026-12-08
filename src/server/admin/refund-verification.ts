/** Provisional provider-neutral evidence gate. No completion or payment/seat/ticket mutation. */
import type { SqlExecutor } from '../db/sql';
import { AppError } from '../lib/errors';
import { UUID } from './queries';

export interface RefundEvidenceTarget {
  provider:string; paymentKey:string; merchantRef:string; currency:string; total:bigint;
  providerRefundId:string|null; alreadyLinkedIds:readonly string[];
}
export interface CancelFact { id:string; amount:bigint; state:'SUCCEEDED'|'PENDING'|'FAILED'|'UNKNOWN' }
/** Only a trusted server adapter may create observations. Not an HTTP request body. */
export type CancelObservation = {kind:'UNAVAILABLE'}|{kind:'OBSERVED';provider:string;paymentKey:string;merchantRef:string;currency:string;merchantVerified:boolean;cancels:readonly CancelFact[]};
export type EvidenceDecision = {kind:'PENDING';reason:string}|{kind:'SELECT_CANDIDATE';ids:string[]}|{kind:'MATCHED';id:string};
export function validCancelId(id:unknown):id is string {return typeof id==='string'&&/^[\x21-\x7e]{1,200}$/.test(id);}
export function assessCancelEvidence(target:RefundEvidenceTarget,obs:CancelObservation):EvidenceDecision {
  const pending=(reason:string):EvidenceDecision=>({kind:'PENDING',reason});
  if(obs.kind!=='OBSERVED')return pending('PROVIDER_UNAVAILABLE');
  if(!target.paymentKey||!target.merchantRef||target.total<=BigInt(0)||obs.provider!==target.provider||obs.paymentKey!==target.paymentKey||obs.merchantRef!==target.merchantRef||obs.currency!==target.currency||obs.merchantVerified!==true)return pending('PAYMENT_IDENTITY_MISMATCH');
  const ids=new Set<string>();
  for(const c of obs.cancels){if(!validCancelId(c.id)||ids.has(c.id)||typeof c.amount!=='bigint'||c.amount<=BigInt(0)||!['SUCCEEDED','PENDING','FAILED','UNKNOWN'].includes(c.state))return pending('INVALID_EVIDENCE');ids.add(c.id);}
  const candidates=obs.cancels.filter(c=>c.state==='SUCCEEDED'&&c.amount===target.total&&!target.alreadyLinkedIds.includes(c.id));
  if(target.providerRefundId!==null){const chosen=candidates.find(c=>c.id===target.providerRefundId);return chosen?{kind:'MATCHED',id:chosen.id}:pending('SELECTED_CANCEL_NOT_VERIFIED');}
  // Even one candidate requires explicit operator selection, per API_SPEC §5.3.
  return candidates.length?{kind:'SELECT_CANDIDATE',ids:candidates.map(c=>c.id).sort()}:pending('NO_VERIFIED_CANDIDATE');
}
export function parsePgExecution(value:unknown):{providerRefundId:string|null} {
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>k!=='providerRefundId'))throw new AppError('VALIDATION_FAILED','PG 실행 기록 형식이 올바르지 않습니다.');
  const id=(value as {providerRefundId?:unknown}).providerRefundId;
  if(id!==undefined&&!validCancelId(id))throw new AppError('VALIDATION_FAILED','PG 환불 식별자가 올바르지 않습니다.');
  return {providerRefundId:id??null};
}
/** Approval is an immutable audit record bound to a single refund request.
 * The caller must authorize REFUND_APPROVE in this transaction.
 */
export async function approveRefund(tx:SqlExecutor,id:string,adminId:string){
  if(!UUID.test(id))throw new AppError('VALIDATION_FAILED','환불 식별자가 올바르지 않습니다.');
  const missing=()=>new AppError('NOT_FOUND','환불 요청을 찾을 수 없습니다.');
  const [ref]=await tx<{order_id:string;payment_id:string}>(`SELECT order_id,payment_id FROM refunds WHERE id=$1::uuid`,[id]);if(!ref)throw missing();
  await tx(`SELECT id FROM orders WHERE id=$1::uuid FOR UPDATE`,[ref.order_id]);
  const [payment]=await tx<{status:string}>(`SELECT status FROM payments WHERE id=$1::uuid FOR UPDATE`,[ref.payment_id]);
  const [row]=await tx<{status:string;total_amount:string}>(`SELECT status,total_amount::text FROM refunds WHERE id=$1::uuid FOR UPDATE`,[id]);
  if(!row||!payment)throw missing();
  if(row.status!=='REQUESTED'||payment.status!=='SUCCEEDED')throw new AppError('INVALID_STATE_TRANSITION','현재 환불 요청을 승인할 수 없습니다.');
  const prior=await tx(`SELECT id FROM admin_audit_logs WHERE action='REFUND_APPROVE' AND target_type='REFUND' AND target_id=$1::uuid AND after_data->>'totalAmount'=$2`,[id,row.total_amount]);
  if(prior.length)return {id,status:'REQUESTED',approved:true,changed:false};
  await tx(`INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,after_data) VALUES($1::uuid,'REFUND_APPROVE','REFUND',$2::uuid,jsonb_build_object('totalAmount',$3::text,'approved',true)) RETURNING id`,[adminId,id,row.total_amount]);
  return {id,status:'REQUESTED',approved:true,changed:true};
}
/** Record the operator's claim, not refund success. Lock order -> payment -> refund. */
export async function recordPgExecution(tx:SqlExecutor,id:string,adminId:string,providerRefundId:string|null){
  if(!UUID.test(id)||providerRefundId!==null&&!validCancelId(providerRefundId))throw new AppError('VALIDATION_FAILED','환불 식별자가 올바르지 않습니다.');
  const missing=()=>new AppError('NOT_FOUND','환불 요청을 찾을 수 없습니다.');
  const conflict=()=>new AppError('INVALID_STATE_TRANSITION','현재 환불 상태에서는 PG 실행 기록을 변경할 수 없습니다.');
  const [ref]=await tx<{order_id:string;payment_id:string}>(`SELECT order_id,payment_id FROM refunds WHERE id=$1::uuid`,[id]);if(!ref)throw missing();
  await tx(`SELECT id FROM orders WHERE id=$1::uuid FOR UPDATE`,[ref.order_id]);
  const [payment]=await tx<{status:string}>(`SELECT status FROM payments WHERE id=$1::uuid FOR UPDATE`,[ref.payment_id]);
  const [row]=await tx<{status:string;provider_refund_id:string|null;pg_executed_by_admin_id:string|null}>(`SELECT status,provider_refund_id,pg_executed_by_admin_id FROM refunds WHERE id=$1::uuid FOR UPDATE`,[id]);
  if(!row||!payment)throw missing();
  if(payment.status!=='SUCCEEDED')throw conflict();
  const [mode]=await tx<{provider:string}>(`SELECT provider FROM payments WHERE id=$1::uuid`,[ref.payment_id]);
  if(mode?.provider==='MANUAL_TRANSFER')throw new AppError('INVALID_STATE_TRANSITION','수동 계좌이체 환불은 PG 실행으로 기록할 수 없습니다.');
  if(row.status==='VERIFYING'&&row.pg_executed_by_admin_id!==null&&row.provider_refund_id===providerRefundId)return {id,status:'VERIFYING',changed:false,verification:'PENDING'};
  if(row.status!=='REQUESTED'||row.provider_refund_id!==null||row.pg_executed_by_admin_id!==null)throw conflict();
  const approval=await tx(`SELECT a.id FROM admin_audit_logs a JOIN refunds r ON r.id=a.target_id WHERE a.action='REFUND_APPROVE' AND a.target_type='REFUND' AND r.id=$1::uuid AND a.after_data->>'totalAmount'=r.total_amount::text`,[id]);
  if(!approval.length)throw new AppError('INVALID_STATE_TRANSITION','환불 승인 후 PG 실행을 기록할 수 있습니다.');
  const updated=await tx(`UPDATE refunds SET status='VERIFYING',pg_executed_by_admin_id=$2::uuid,provider_refund_id=$3,updated_at=clock_timestamp() WHERE id=$1::uuid AND status='REQUESTED' RETURNING id`,[id,adminId,providerRefundId]);
  if(updated.length!==1)throw conflict();
  await tx(`INSERT INTO admin_audit_logs (admin_id,action,target_type,target_id,before_data,after_data) VALUES ($1::uuid,'REFUND_PG_EXECUTED','REFUND',$2::uuid,'{"status":"REQUESTED"}'::jsonb,'{"status":"VERIFYING"}'::jsonb) RETURNING id`,[adminId,id]);
  return {id,status:'VERIFYING',changed:true,verification:'PENDING'};
}
