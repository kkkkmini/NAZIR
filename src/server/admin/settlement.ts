/** Independent settlement kernel. Internal only, never accept observations or seat policy from HTTP.
 * Caller must authorize the admin inside the same READ COMMITTED transaction.
 * The event sink MUST append an agreed durable outbox event using the supplied executor.
 * No real app wiring until Step 6 cancellation evidence and Step 9 event contract are agreed.
 */
import { SALES_CUTOFF_SQL } from '../catalog/sales-cutoff';
import type { SqlExecutor } from '../db/sql';
import { AppError } from '../lib/errors';
import { lockSeatsSorted } from '../booking/locks';
import { assessCancelEvidence,type CancelObservation } from './refund-verification';
import { releaseEligibility } from './recovery-policy';
import { refundReason } from './refund-request';
import {verifyRecordedSeatIntake} from './seat-refund-intake';
export type SeatReturnPolicy='AVAILABLE'|'BLOCKED';
export interface SettlementEvent {
  kind:'REFUND_COMPLETED'|'REVIEW_SEATS_RELEASED';
  orderId:string;orderNumber:string;status:string;releasedSeats:number;
  refundId?:string;refundAmount?:string;
}
export type SettlementEventSink=(tx:SqlExecutor,event:SettlementEvent)=>Promise<void>;
interface OrderRow {id:string;order_number:string;identity_subject_id:string;show_session_id:string;status:string;confirmed_payment_id:string|null}
interface PaymentRow {id:string;provider:string;status:string;role:string|null;approved_amount:bigint|null;refunded_amount:bigint;provider_payment_id:string|null;merchant_payment_ref:string;currency:string}
interface RefundRow {id:string;payment_id:string;provider:string;provider_refund_id:string|null;refund_type:string;status:string;total_amount:bigint;pg_executed_by_admin_id:string|null;customer_seats_released_at:Date|null}
interface ItemRow {id:string;session_seat_id:string;price:bigint}
const conflict=(reason:string)=>new AppError('INVALID_STATE_TRANSITION','현재 상태에서는 정산할 수 없습니다.',{reason});
const missing=()=>new AppError('NOT_FOUND','정산 대상을 찾을 수 없습니다.');
async function exactly(tx:SqlExecutor,sql:string,params:unknown[],count=1){if((await tx(sql,params)).length!==count)throw conflict('CONCURRENT_OR_INCONSISTENT');}
async function lockOrder(tx:SqlExecutor,id:string){
  const [ref]=await tx<{identity_subject_id:string;show_session_id:string}>(`SELECT identity_subject_id,show_session_id FROM orders WHERE id=$1::uuid`,[id]);if(!ref)throw missing();
  const [quota]=await tx<{counted_seats:number}>(`SELECT counted_seats FROM purchase_quotas WHERE identity_subject_id=$1::uuid AND show_session_id=$2::uuid FOR UPDATE`,[ref.identity_subject_id,ref.show_session_id]);if(!quota)throw conflict('QUOTA_MISSING');
  const [order]=await tx<OrderRow>(`SELECT id,order_number,identity_subject_id,show_session_id,status,confirmed_payment_id FROM orders WHERE id=$1::uuid FOR UPDATE`,[id]);
  if(!order||order.identity_subject_id!==ref.identity_subject_id||order.show_session_id!==ref.show_session_id)throw conflict('ORDER_CHANGED');
  const payments=await tx<PaymentRow>(`SELECT id,provider,status,role,approved_amount,refunded_amount,provider_payment_id,merchant_payment_ref,currency FROM payments WHERE order_id=$1::uuid ORDER BY id FOR UPDATE`,[id]);
  return {order,payments,quota:quota.counted_seats};
}
async function returnQuota(tx:SqlExecutor,o:OrderRow,n:number){
  if(n===0)return;
  await exactly(tx,`UPDATE purchase_quotas SET counted_seats=counted_seats-$3::int,version=version+1,updated_at=clock_timestamp() WHERE identity_subject_id=$1::uuid AND show_session_id=$2::uuid AND counted_seats >= $3::int RETURNING counted_seats`,[o.identity_subject_id,o.show_session_id,n]);
}
async function orderTransition(tx:SqlExecutor,o:OrderRow,to:string,adminId:string){
  await exactly(tx,`UPDATE orders SET status=$2,closed_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1::uuid AND status=$3 RETURNING id`,[o.id,to,o.status]);
  await tx(`INSERT INTO order_status_logs (order_id,from_status,to_status,source,admin_id) VALUES ($1::uuid,$2,$3,'ADMIN',$4::uuid) RETURNING id`,[o.id,o.status,to,adminId]);
}
async function audit(tx:SqlExecutor,adminId:string,action:string,targetType:string,id:string,before:string,after:string,note:string|null=null){
  await tx(`INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,before_data,after_data,evidence_note) VALUES ($1::uuid,$2,$3,$4::uuid,jsonb_build_object('status',$5::text),jsonb_build_object('status',$6::text),$7) RETURNING id`,[adminId,action,targetType,id,before,after,note]);
}
/** Fresh, server-origin cancel observation supplied by the caller after external lookup.
 * No provider calls inside this function. No writes on inconsistent ownership; preserve VERIFYING for review.
 * Converted hold history remains immutable in meaning: completed refund_items remove it from derived quota.
 */
type ExpectedRefund={paymentId:string;cancelId:string;totalAmount:string;executedBy:string;refundType?:'SEAT'|'PAYMENT_EXCESS'};
type SettlementProof={kind:"PG";observation:CancelObservation;expectedExcess?:ExpectedRefund}|{kind:"MANUAL_TEST";referenceHash:string}|{kind:"MANUAL_ATTESTED"};
export async function completeVerifiedRefund(tx:SqlExecutor,id:string,adminId:string,observation:CancelObservation,policy:SeatReturnPolicy,event: SettlementEventSink,expectedExcess?:ExpectedRefund){
  return completeRefundWithProof(tx,id,adminId,{kind:"PG",observation,expectedExcess},policy,event);
}
/** Internal manual-transfer rehearsal only. Proof must already be persisted under the order lock.
 * No PG identifiers or provider success flags are synthesized. */
export async function completeManualTestRefund(tx:SqlExecutor,id:string,adminId:string,referenceHash:string,event:SettlementEventSink){
  return completeRefundWithProof(tx,id,adminId,{kind:"MANUAL_TEST",referenceHash},"BLOCKED",event);
}
export async function completeAttestedManualRefund(tx:SqlExecutor,id:string,adminId:string,event:SettlementEventSink){
 return completeRefundWithProof(tx,id,adminId,{kind:"MANUAL_ATTESTED"},"BLOCKED",event);
}
async function completeRefundWithProof(tx:SqlExecutor,id:string,adminId:string,proof:SettlementProof,policy:SeatReturnPolicy,event:SettlementEventSink){
  const expectedExcess=proof.kind==="PG"?proof.expectedExcess:undefined;
  if((policy!=='AVAILABLE'&&policy!=='BLOCKED')||typeof event!=='function')throw conflict('INTEGRATION_NOT_CONFIGURED');
  const [ref]=await tx<{order_id:string}>(`SELECT order_id FROM refunds WHERE id=$1::uuid`,[id]);if(!ref)throw missing();
  const {order:o,payments,quota}=await lockOrder(tx,ref.order_id);
  const refunds=await tx<RefundRow>(`SELECT id,payment_id,provider,provider_refund_id,refund_type,status,total_amount,pg_executed_by_admin_id,customer_seats_released_at FROM refunds WHERE order_id=$1::uuid ORDER BY id FOR UPDATE`,[o.id]);
  const r=refunds.find(x=>x.id===id);if(!r)throw missing();
  if(expectedExcess&&(r.refund_type!==(expectedExcess.refundType??'PAYMENT_EXCESS')||r.payment_id!==expectedExcess.paymentId||r.provider_refund_id!==expectedExcess.cancelId||String(r.total_amount)!==expectedExcess.totalAmount||r.pg_executed_by_admin_id!==expectedExcess.executedBy))throw conflict('REFUND_CHANGED');
  const p=payments.find(x=>x.id===r.payment_id);
  if(!p||p.status!=='SUCCEEDED'||p.approved_amount===null||r.provider!==p.provider)throw conflict('PAYMENT_NOT_VERIFIABLE');
  if(r.refund_type!=='SEAT'&&r.refund_type!=='PAYMENT_EXCESS'||p.role!==(r.refund_type==='SEAT'?'PRIMARY':'EXCESS'))throw conflict('ROLE_MISMATCH');
  const total=BigInt(r.total_amount);
  if(proof.kind==="PG"){
    if(p.provider==="MANUAL_TRANSFER"||!p.provider_payment_id||!r.provider_refund_id||r.pg_executed_by_admin_id===null)throw conflict('PAYMENT_NOT_VERIFIABLE');
    const linked=await tx<{provider_refund_id:string}>(`SELECT provider_refund_id FROM refunds WHERE provider=$1 AND provider_refund_id=$2 AND id<>$3::uuid`,[p.provider,r.provider_refund_id,id]);
    const decision=assessCancelEvidence({provider:p.provider,paymentKey:p.provider_payment_id,merchantRef:p.merchant_payment_ref,currency:p.currency,total,providerRefundId:r.provider_refund_id,alreadyLinkedIds:linked.map(x=>x.provider_refund_id)},proof.observation);
    if(decision.kind!=='MATCHED')throw conflict('REFUND_EVIDENCE_NOT_MATCHED');
  }else{
    if(p.provider!=="MANUAL_TRANSFER"||r.refund_type!=="SEAT"||p.provider_payment_id!==null||r.provider_refund_id!==null||r.pg_executed_by_admin_id!==null||(proof.kind==="MANUAL_TEST"&&!/^[a-f0-9]{64}$/.test(proof.referenceHash)))throw conflict('MANUAL_REFUND_NOT_VERIFIABLE');
    const facts=proof.kind==="MANUAL_TEST"?await tx(`SELECT id FROM admin_audit_logs WHERE target_type='REFUND' AND target_id=$1::uuid AND action='MANUAL_REFUND_OUTGOING_VERIFIED' AND after_data->>'referenceHash'=$2 AND after_data->>'amountWon'=$3 AND after_data->>'paymentId'=$4`,[id,proof.referenceHash,total.toString(),p.id]):await tx(`SELECT id FROM admin_audit_logs WHERE target_type='REFUND' AND target_id=$1::uuid AND action='MANUAL_REFUND_PAYOUT_ATTESTED' AND after_data->>'amountWon'=$2 AND after_data->>'paymentId'=$3`,[id,total.toString(),p.id]);
    if(facts.length!==1)throw conflict('REFUND_EVIDENCE_NOT_MATCHED');
  }
  if(r.status==='COMPLETED')return {id,status:'COMPLETED' as const,changed:false,orderStatus:o.status,releasedSeats:0};
  if(r.status!=='VERIFYING')throw conflict('REFUND_NOT_VERIFYING');
  const completed=refunds.filter(x=>x.payment_id===p.id&&x.status==='COMPLETED').reduce((n,x)=>n+BigInt(x.total_amount),BigInt(0));
  const reserved=refunds.filter(x=>x.payment_id===p.id&&['REQUESTED','VERIFYING'].includes(x.status)).reduce((n,x)=>n+BigInt(x.total_amount),BigInt(0));
  if(completed!==BigInt(p.refunded_amount)||completed+reserved>BigInt(p.approved_amount)||total<=BigInt(0))throw conflict('REFUND_LEDGER_MISMATCH');
  const items=await tx<ItemRow & {amount:bigint}>(`SELECT i.id,i.session_seat_id,i.price,ri.amount FROM refund_items ri JOIN order_items i ON i.id=ri.order_item_id AND i.order_id=ri.order_id WHERE ri.refund_id=$1::uuid ORDER BY i.id`,[id]);
  const alreadyReleased=r.customer_seats_released_at!=null;
  if(proof.kind==="MANUAL_ATTESTED"&&!alreadyReleased)throw conflict("CUSTOMER_REFUND_PROOF_REQUIRED");
  if(alreadyReleased&&(proof.kind==="PG"||r.refund_type!=="SEAT"))throw conflict("CUSTOMER_REFUND_PROOF_REQUIRED");
  let releasedSeats=0;
  if(r.refund_type==='PAYMENT_EXCESS'&&items.length)throw conflict('EXCESS_HAS_ITEMS');
  if(r.refund_type==='SEAT'){
    if(o.status!=='PAID'||o.confirmed_payment_id!==p.id||!items.length||items.length>10||items.reduce((n,i)=>n+BigInt(i.amount),BigInt(0))!==total||items.some(i=>BigInt(i.amount)!==BigInt(i.price)))throw conflict('SEAT_REFUND_INCONSISTENT');
    const duplicate=await tx(`SELECT ri.id FROM refund_items ri JOIN refunds r ON r.id=ri.refund_id WHERE ri.order_item_id=ANY($1::uuid[]) AND r.id<>$2::uuid AND r.status IN ('REQUESTED','VERIFYING','COMPLETED')`,[items.map(i=>i.id),id]);if(duplicate.length)throw conflict('DUPLICATE_SEAT_REFUND');
    if(alreadyReleased){
      const tickets=await tx(`SELECT id FROM tickets WHERE order_item_id=ANY($1::uuid[]) AND status='VOID' ORDER BY id FOR UPDATE`,[items.map(i=>i.id)]);
      if(tickets.length!==items.length)throw conflict('CUSTOMER_TICKETS_NOT_VOID');
    }else{
    if(quota<items.length)throw conflict('SEAT_REFUND_INCONSISTENT');
    const seats=await lockSeatsSorted(tx,items.map(i=>i.session_seat_id));
    if(seats.length!==items.length||items.some(i=>!seats.some(s=>s.id===i.session_seat_id&&s.status==='SOLD'&&s.soldOrderItemId===i.id&&s.showSessionId===o.show_session_id)))throw conflict('SEAT_OWNERSHIP_MISMATCH');
    const holds=await tx<{order_item_id:string;status:string}>(`SELECT order_item_id,status FROM seat_holds WHERE order_id=$1::uuid AND order_item_id=ANY($2::uuid[]) ORDER BY id FOR UPDATE`,[o.id,items.map(i=>i.id)]);
    if(holds.length!==items.length||holds.some(h=>h.status!=='CONVERTED'))throw conflict('HOLD_INCONSISTENT');
    const tickets=await tx<{id:string;order_item_id:string;status:string}>(`SELECT id,order_item_id,status FROM tickets WHERE order_item_id=ANY($1::uuid[]) ORDER BY id FOR UPDATE`,[items.map(i=>i.id)]);
    if(tickets.length!==items.length||tickets.some(t=>t.status!=='ISSUED'))throw conflict('TICKET_NOT_ELIGIBLE');
    if(expectedExcess?.refundType==='SEAT'||proof.kind==="MANUAL_TEST")await verifyRecordedSeatIntake(tx,id);
    // Never return inventory to sale after closure or performance start. A caller's
    // AVAILABLE request is only an upper bound; paper-ticket eligibility remains external.
    const [sale]=await tx<{sellable:boolean}>(`SELECT (ss.sales_status='ON_SALE' AND c.t<ss.starts_at-${SALES_CUTOFF_SQL}
      AND sh.status='PUBLISHED' AND (sh.sales_opens_at IS NULL OR sh.sales_opens_at<=c.t)
      AND (sh.sales_closes_at IS NULL OR sh.sales_closes_at>c.t)) AS sellable
      FROM show_sessions ss JOIN shows sh ON sh.id=ss.show_id CROSS JOIN (SELECT clock_timestamp() AS t) c WHERE ss.id=$1::uuid`,[o.show_session_id]);
    const returnStatus=policy==='AVAILABLE'&&sale?.sellable===true?'AVAILABLE':'BLOCKED';
    for(const i of items){
      await exactly(tx,`UPDATE session_seats SET status=$2,sold_order_item_id=NULL,updated_at=clock_timestamp() WHERE id=$1::uuid AND status='SOLD' AND sold_order_item_id=$3::uuid RETURNING id`,[i.session_seat_id,returnStatus,i.id]);
      await tx(`INSERT INTO seat_status_logs(session_seat_id,from_status,to_status,order_item_id,actor_type,admin_id) VALUES ($1::uuid,'SOLD',$2,$3::uuid,'ADMIN',$4::uuid) RETURNING id`,[i.session_seat_id,returnStatus,i.id,adminId]);
    }
    await exactly(tx,`UPDATE tickets SET status='VOID',voided_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=ANY($1::uuid[]) AND status='ISSUED' RETURNING id`,[tickets.map(t=>t.id)],tickets.length);
    await returnQuota(tx,o,items.length);
    releasedSeats=items.length;
    }
  }
  await exactly(tx,`UPDATE payments SET refunded_amount=refunded_amount+$2::bigint,updated_at=clock_timestamp() WHERE id=$1::uuid AND status='SUCCEEDED' AND refunded_amount+$2::bigint<=approved_amount RETURNING id`,[p.id,total.toString()]);
  await exactly(tx,`UPDATE refunds SET status='COMPLETED',verified_at=clock_timestamp(),completed_at=clock_timestamp(),updated_at=clock_timestamp(),refund_destination_encrypted=CASE WHEN $2::boolean THEN refund_destination_encrypted ELSE NULL END WHERE id=$1::uuid AND status='VERIFYING' RETURNING id`,[id,proof.kind==="MANUAL_ATTESTED"]);
  let status=o.status;
  // Full refund only after all successful payments are fully refunded and no unresolved attempts.
  const allMoney=payments.length>0&&payments.every(x=>x.status==='SUCCEEDED'?x.approved_amount!==null&&BigInt(x.refunded_amount)+(x.id===p.id?total:BigInt(0))===BigInt(x.approved_amount):['FAILED','CANCELED'].includes(x.status));
  const [remaining]=await tx<{n:number}>(`SELECT count(*)::int AS n FROM order_items i WHERE i.order_id=$1::uuid AND NOT EXISTS (SELECT 1 FROM refund_items ri JOIN refunds r ON r.id=ri.refund_id WHERE ri.order_item_id=i.id AND r.status='COMPLETED')`,[o.id]);
  if(allMoney&&(o.status==='UNFULFILLED'||o.status==='PAID'&&remaining.n===0)){await orderTransition(tx,o,'REFUNDED',adminId);status='REFUNDED';}
  await audit(tx,adminId,'REFUND_COMPLETE','REFUND',id,'VERIFYING','COMPLETED');
  await event(tx,{kind:'REFUND_COMPLETED',orderId:o.id,orderNumber:o.order_number,status,releasedSeats,refundId:id,refundAmount:total.toString()});
  return {id,status:'COMPLETED' as const,changed:true,orderStatus:status,releasedSeats};
}
/** Conservative D-014 path only. Keeps review cases open for excess refund handling. */
export async function releaseReviewSeats(tx:SqlExecutor,orderId:string,adminId:string,note:string,event:SettlementEventSink){
  if(typeof event!=='function')throw conflict('INTEGRATION_NOT_CONFIGURED');
  const reason=refundReason(note);
  const {order:o,payments,quota}=await lockOrder(tx,orderId);
  if(o.status==='UNFULFILLED')return {id:orderId,status:o.status,changed:false,releasedSeats:0};
  const items=await tx<ItemRow>(`SELECT id,session_seat_id,price FROM order_items WHERE order_id=$1::uuid ORDER BY id`,[orderId]);
  if(!items.length||items.length>10||quota<items.length)throw conflict('QUOTA_OR_ITEMS_INCONSISTENT');
  const seats=await lockSeatsSorted(tx,items.map(i=>i.session_seat_id));
  if(seats.length!==items.length||seats.some(s=>s.status!=='AVAILABLE'||s.soldOrderItemId!==null||s.showSessionId!==o.show_session_id))throw conflict('SEAT_INCONSISTENT');
  const holds=await tx<{id:string;status:string;order_item_id:string}>(`SELECT id,status,order_item_id FROM seat_holds WHERE order_id=$1::uuid ORDER BY id FOR UPDATE`,[orderId]);
  const result=releaseEligibility(o.status,o.confirmed_payment_id,payments,holds);
  if(result==='PAYMENT_IN_PROGRESS')throw new AppError('PAYMENT_IN_PROGRESS','결제 결과 확인이 필요합니다.');
  if(result!=='ELIGIBLE'||holds.length!==items.length||items.some(i=>!holds.some(h=>h.order_item_id===i.id)))throw conflict('RELEASE_NOT_ELIGIBLE');
  const tickets=await tx(`SELECT id FROM tickets WHERE order_item_id=ANY($1::uuid[]) ORDER BY id FOR UPDATE`,[items.map(i=>i.id)]);if(tickets.length)throw conflict('TICKETS_ALREADY_EXIST');
  await exactly(tx,`UPDATE seat_holds SET status='RELEASED',released_reason='ADMIN_RESOLVED',ended_at=clock_timestamp(),updated_at=clock_timestamp() WHERE order_id=$1::uuid AND status='CONFIRMING' RETURNING id`,[orderId],items.length);
  await returnQuota(tx,o,items.length);
  await orderTransition(tx,o,'UNFULFILLED',adminId);
  await audit(tx,adminId,'RELEASE_SEATS','ORDER',orderId,'REVIEW_REQUIRED','UNFULFILLED',reason);
  await event(tx,{kind:'REVIEW_SEATS_RELEASED',orderId,orderNumber:o.order_number,status:'UNFULFILLED',releasedSeats:items.length});
  return {id:orderId,status:'UNFULFILLED',changed:true,releasedSeats:items.length};
}
