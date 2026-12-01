/** Internal orchestration for refund lookup, not a settlement or HTTP endpoint.
 * The injected adapter must use the configured merchant and never accept facts from a browser.
 * Auth -> snapshot -> PG outside tx -> fresh auth + order/payment/refund locks -> compare.
 */
import type { SqlExecutor, TxRunner } from '../db/sql';
import { AppError } from '../lib/errors';
import { requireAdminInTx } from './session-store';
import type {AdminAccess} from './auth-access';
import { UUID } from './queries';
import { assessCancelEvidence, validCancelId, type CancelObservation, type EvidenceDecision, type RefundEvidenceTarget } from './refund-verification';

export interface RefundLookupPort {
  readonly provider: string;
  lookup(input: { paymentKey: string; merchantRef: string }): Promise<CancelObservation>;
}
export interface RefundLookupDeps {
  tx: TxRunner;
  allowPasswordOnly: AdminAccess;
  provider: RefundLookupPort | null;
}
interface Snapshot {
  id: string; order_id: string; payment_id: string; refund_status: string;
  refund_provider: string; provider_refund_id: string|null; total_amount: bigint|string;
  pg_executed_by_admin_id: string|null; payment_status: string; payment_provider: string;
  payment_key: string|null; merchant_ref: string; currency: string;
}
const projection = 'r.id,r.order_id,r.payment_id,r.status AS refund_status,r.provider AS refund_provider,r.provider_refund_id,r.total_amount,r.pg_executed_by_admin_id,p.status AS payment_status,p.provider AS payment_provider,p.provider_payment_id AS payment_key,p.merchant_payment_ref AS merchant_ref,p.currency';
const read = async (tx:SqlExecutor,id:string) => (await tx<Snapshot>(`SELECT ${projection} FROM refunds r JOIN payments p ON p.id=r.payment_id AND p.order_id=r.order_id WHERE r.id=$1::uuid`,[id]))[0];
function eligible(s:Snapshot|undefined):s is Snapshot & {payment_key:string} {
  return !!s && s.refund_status==='VERIFYING' && s.pg_executed_by_admin_id!==null && s.payment_status==='SUCCEEDED' && s.refund_provider===s.payment_provider && !!s.payment_key;
}
function same(a:Snapshot,b:Snapshot):boolean {
  return a.id===b.id&&a.order_id===b.order_id&&a.payment_id===b.payment_id&&a.refund_status===b.refund_status&&a.refund_provider===b.refund_provider&&a.payment_provider===b.payment_provider&&a.provider_refund_id===b.provider_refund_id&&a.pg_executed_by_admin_id===b.pg_executed_by_admin_id&&a.payment_status===b.payment_status&&a.payment_key===b.payment_key&&a.merchant_ref===b.merchant_ref&&a.currency===b.currency&&BigInt(a.total_amount)===BigInt(b.total_amount);
}
export type RefundLookupResult =
  | { kind:'UNAUTHORIZED' }
  | { kind:'PENDING';reason:string }
  | { kind:'SELECT_CANDIDATE';ids:string[] }
  | { kind:'EVIDENCE_MATCHED';id:string;selectionRecorded:boolean }
  | { kind:'ALREADY_COMPLETED';id:string };
const pending=(reason:string):RefundLookupResult=>({kind:'PENDING',reason});

/** A selection is recorded only after successful exact evidence checks. It never finalizes a refund.
 * A later settlement transaction must repeat all monetary/seat/ownership checks and bind evidence to the same payment.
 */
export async function lookupRefundEvidence(deps:RefundLookupDeps,sessionToken:string|null,refundId:string,selection?:string):Promise<RefundLookupResult> {
  if(!UUID.test(refundId)||selection!==undefined&&!validCancelId(selection))throw new AppError('VALIDATION_FAILED','환불 식별자가 올바르지 않습니다.');
  refundId=refundId.toLowerCase();
  const before=await deps.tx(async tx=>{
    const a=await requireAdminInTx(tx,sessionToken,'REFUND_VERIFY',deps.allowPasswordOnly);
    return a?{adminId:a.id,sessionId:a.sessionId,snapshot:await read(tx,refundId)}:null;
  });
  if(!before)return {kind:'UNAUTHORIZED'};
  const initial=before.snapshot;
  if(initial?.refund_status==='COMPLETED'){
    if(selection!==undefined&&selection!==initial.provider_refund_id)return pending('SELECTION_ALREADY_RECORDED');
    return {kind:'ALREADY_COMPLETED',id:refundId};
  }
  if(!eligible(initial))return pending('REFUND_NOT_VERIFYING');
  if(selection!==undefined&&initial.provider_refund_id!==null&&selection!==initial.provider_refund_id)return pending('SELECTION_ALREADY_RECORDED');
  if(!deps.provider||deps.provider.provider!==initial.payment_provider)return pending('PROVIDER_UNAVAILABLE');
  let obs:CancelObservation;
  try{obs=await deps.provider.lookup({paymentKey:initial.payment_key,merchantRef:initial.merchant_ref});}
  catch{return pending('PROVIDER_UNAVAILABLE');}
  return deps.tx(async tx=>{
    const a=await requireAdminInTx(tx,sessionToken,'REFUND_VERIFY',deps.allowPasswordOnly);
    if(!a||a.id!==before.adminId||a.sessionId!==before.sessionId)return {kind:'UNAUTHORIZED'};
    // Preserve global lock order. Neither quota nor seat/order state is mutated.
    await tx(`SELECT id FROM orders WHERE id=$1::uuid FOR UPDATE`,[initial.order_id]);
    await tx(`SELECT id FROM payments WHERE id=$1::uuid FOR UPDATE`,[initial.payment_id]);
    await tx(`SELECT id FROM refunds WHERE id=$1::uuid FOR UPDATE`,[refundId]);
    const current=await read(tx,refundId);
    if(!eligible(current)||!same(initial,current))return pending('REFUND_CHANGED');
    const linked=await tx<{provider_refund_id:string}>(`SELECT provider_refund_id FROM refunds WHERE provider=$1 AND id<>$2::uuid AND provider_refund_id IS NOT NULL AND provider_refund_id=ANY($3::text[])`,[current.refund_provider,refundId,obs.kind==='OBSERVED'?obs.cancels.map(c=>c.id):[]]);
    const target:RefundEvidenceTarget={provider:current.refund_provider,paymentKey:current.payment_key,merchantRef:current.merchant_ref,currency:current.currency,total:BigInt(current.total_amount),providerRefundId:current.provider_refund_id??selection??null,alreadyLinkedIds:linked.map(x=>x.provider_refund_id)};
    const decision:EvidenceDecision=assessCancelEvidence(target,obs);
    if(decision.kind!=='MATCHED')return decision;
    if(current.provider_refund_id!==null)return {kind:'EVIDENCE_MATCHED',id:decision.id,selectionRecorded:false};
    // UNIQUE(provider,provider_refund_id) is the final concurrency guard across different orders.
    // A conflict must roll back; integration must map that constraint after transaction failure.
    const changed=await tx(`UPDATE refunds SET provider_refund_id=$2,updated_at=clock_timestamp() WHERE id=$1::uuid AND status='VERIFYING' AND provider_refund_id IS NULL RETURNING id`,[refundId,decision.id]);
    if(changed.length!==1)throw new Error('Refund selection lost under lock');
    await tx(`INSERT INTO admin_audit_logs (admin_id,action,target_type,target_id,after_data) VALUES ($1::uuid,'REFUND_SELECT_CANCEL','REFUND',$2::uuid,'{"status":"VERIFYING","selectionRecorded":true}'::jsonb) RETURNING id`,[a.id,refundId]);
    return {kind:'EVIDENCE_MATCHED',id:decision.id,selectionRecorded:true};
  });
}
