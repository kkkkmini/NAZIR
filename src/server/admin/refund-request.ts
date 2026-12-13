/** Phase 1 refund requests only. No PG call, no payment/seat/ticket/quota change. */
import type { SqlExecutor } from '../db/sql';
import { AppError } from '../lib/errors';
import { UUID } from './queries';
export type RefundRequest = {paymentId:string;refundType:'SEAT';items:{orderItemId:string;amount:number}[];reason:string}|{paymentId:string;refundType:'PAYMENT_EXCESS';amount:number;reason:string};
const invalid=()=>new AppError('VALIDATION_FAILED','환불 요청 형식이 올바르지 않습니다.');
export class RefundLimitError extends Error {
  constructor(readonly reason:string){super('Refund request violates payment or seat limits');this.name='RefundLimitError';}
}
function obj(value:unknown):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value))throw invalid();return value as Record<string,unknown>;}
function exact(o:Record<string,unknown>,keys:string[]){if(Object.keys(o).length!==keys.length||keys.some(k=>!Object.hasOwn(o,k)))throw invalid();}
function uuid(v:unknown):string{if(typeof v!=='string'||!UUID.test(v))throw invalid();return v.toLowerCase();}
function amount(v:unknown):number{if(typeof v!=='number'||!Number.isSafeInteger(v)||v<=0)throw invalid();return v;}
export function refundReason(v:unknown):string{if(typeof v!=='string'||!v.trim()||v.length>300||[...v].some(c=>c.charCodeAt(0)<32||c.charCodeAt(0)===127))throw invalid();return v.trim();}
export function parseRefundRequest(value:unknown):RefundRequest{
  const o=obj(value);const paymentId=uuid(o.paymentId),reason=refundReason(o.reason);
  if(o.refundType==='SEAT'){
    exact(o,['paymentId','refundType','items','reason']);
    if(!Array.isArray(o.items)||o.items.length<1||o.items.length>10)throw invalid();
    const items=o.items.map(v=>{const item=obj(v);exact(item,['orderItemId','amount']);return {orderItemId:uuid(item.orderItemId),amount:amount(item.amount)};}).sort((a,b)=>a.orderItemId.localeCompare(b.orderItemId));
    if(new Set(items.map(x=>x.orderItemId)).size!==items.length)throw invalid();
    return {paymentId,refundType:'SEAT',items,reason};
  }
  if(o.refundType==='PAYMENT_EXCESS'){exact(o,['paymentId','refundType','amount','reason']);return {paymentId,refundType:'PAYMENT_EXCESS',amount:amount(o.amount),reason};}
  throw invalid();
}
export interface RefundPaymentSnapshot {status:string;role:string|null;approved:bigint|null;refunded:bigint;completed:bigint;inProgress:bigint}
export function checkRefundBudget(p:RefundPaymentSnapshot,type:RefundRequest['refundType'],total:bigint){
  if(p.status!=='SUCCEEDED'||p.role!==(type==='SEAT'?'PRIMARY':'EXCESS')||p.approved===null)throw new RefundLimitError('PAYMENT_NOT_ELIGIBLE');
  if(p.refunded!==p.completed||p.refunded<BigInt(0)||p.inProgress<BigInt(0))throw new RefundLimitError('LEDGER_MISMATCH');
  if(total<=BigInt(0)||p.refunded+p.inProgress+total>p.approved)throw new RefundLimitError('AMOUNT_EXCEEDS_AVAILABLE');
}
export function refundTotal(r:RefundRequest):bigint{return r.refundType==='SEAT'?r.items.reduce((s,i)=>s+BigInt(i.amount),BigInt(0)):BigInt(r.amount);}
/** Authenticate outside this function in the same tx. Order -> payment locks, then validation. */
export async function createRefundRequest(tx:SqlExecutor,orderId:string,r:RefundRequest,adminId:string|null,mode:"PG"|"MANUAL_TRANSFER_TEST"|"CUSTOMER_TRANSFER"="PG"){
  if((adminId===null)!==(mode==="CUSTOMER_TRANSFER"))throw invalid();
  if(!UUID.test(orderId))throw invalid();
  const [order]=await tx<{status:string;confirmed_payment_id:string|null}>(`SELECT status,confirmed_payment_id FROM orders WHERE id=$1::uuid FOR UPDATE`,[orderId]);
  if(!order)throw new AppError('NOT_FOUND','주문을 찾을 수 없습니다.');
  const [p]=await tx<{id:string;provider:string;status:string;role:string|null;approved_amount:bigint|null;refunded_amount:bigint}>(`SELECT id,provider,status,role,approved_amount,refunded_amount FROM payments WHERE id=$1::uuid AND order_id=$2::uuid FOR UPDATE`,[r.paymentId,orderId]);
  if(!p)throw new AppError('NOT_FOUND','결제를 찾을 수 없습니다.');
  if(p.provider==='MANUAL_TRANSFER'&&mode==="PG")throw new RefundLimitError('MANUAL_TRANSFER_REQUIRES_DEDICATED_REFUND');
  if(mode!=="PG"&&(p.provider!=='MANUAL_TRANSFER'||r.refundType!=='SEAT'))throw new RefundLimitError('MANUAL_TRANSFER_SEAT_ONLY');
  const [sums]=await tx<{completed:bigint;in_progress:bigint}>(`SELECT coalesce(sum(total_amount) FILTER (WHERE status='COMPLETED'),0)::bigint AS completed,coalesce(sum(total_amount) FILTER (WHERE status IN ('REQUESTED','VERIFYING')),0)::bigint AS in_progress FROM refunds WHERE payment_id=$1::uuid`,[p.id]);
  const total=refundTotal(r);
  checkRefundBudget({status:p.status,role:p.role,approved:p.approved_amount===null?null:BigInt(p.approved_amount),refunded:BigInt(p.refunded_amount),completed:BigInt(sums.completed),inProgress:BigInt(sums.in_progress)},r.refundType,total);
  if(r.refundType==='SEAT'){
    if(order.status!=='PAID'||order.confirmed_payment_id!==p.id)throw new RefundLimitError('ORDER_NOT_PAID');
    const rows=await tx<{id:string;price:bigint;ticket_status:string|null;sold_order_item_id:string|null;seat_status:string;already_refunding:boolean}>(`SELECT i.id,i.price,k.status AS ticket_status,ss.sold_order_item_id,ss.status AS seat_status,EXISTS(SELECT 1 FROM refund_items ri JOIN refunds r ON r.id=ri.refund_id WHERE ri.order_item_id=i.id AND r.status IN ('REQUESTED','VERIFYING','COMPLETED')) AS already_refunding FROM order_items i JOIN session_seats ss ON ss.id=i.session_seat_id LEFT JOIN tickets k ON k.order_item_id=i.id WHERE i.order_id=$1::uuid AND i.id=ANY($2::uuid[])`,[orderId,r.items.map(x=>x.orderItemId)]);
    if(rows.length!==r.items.length)throw new RefundLimitError('ITEM_NOT_IN_ORDER');
    for(const item of r.items){const row=rows.find(x=>x.id===item.orderItemId)!;
      if(row.already_refunding)throw new RefundLimitError('ITEM_ALREADY_REFUNDING');
      // E-005 unresolved: full seat price only, no inferred cancellation fee; no used/void ticket requests.
      if(BigInt(item.amount)!==BigInt(row.price))throw new RefundLimitError('SEAT_AMOUNT_MUST_EQUAL_PRICE');
      if(row.ticket_status!=='ISSUED'||row.seat_status!=='SOLD'||row.sold_order_item_id!==row.id)throw new RefundLimitError('SEAT_NOT_ELIGIBLE');
    }
  }
  const [refund]=await tx<{id:string}>(`INSERT INTO refunds (order_id,payment_id,refund_type,provider,total_amount,status,reason,requested_by_admin_id) VALUES ($1::uuid,$2::uuid,$3,$4,$5::bigint,'REQUESTED',$6,$7::uuid) RETURNING id`,[orderId,p.id,r.refundType,p.provider,total.toString(),r.reason,adminId]);
  if(!refund)throw new Error('Refund insert failed');
  if(r.refundType==='SEAT')for(const item of r.items)await tx(`INSERT INTO refund_items (refund_id,order_id,order_item_id,amount) VALUES ($1::uuid,$2::uuid,$3::uuid,$4::bigint) RETURNING id`,[refund.id,orderId,item.orderItemId,String(item.amount)]);
  if(adminId!==null)await tx(`INSERT INTO admin_audit_logs (admin_id,action,target_type,target_id,after_data,evidence_note) VALUES ($1::uuid,'REFUND_REQUEST','REFUND',$2::uuid,jsonb_build_object('status','REQUESTED','totalAmount',$3::text,'refundType',$4::text),$5) RETURNING id`,[adminId,refund.id,total.toString(),r.refundType,r.reason]);
  return {id:refund.id,orderId,paymentId:p.id,refundType:r.refundType,totalAmount:total.toString(),status:'REQUESTED' as const};
}
/** Pre-PG withdrawal only. Lock order/payment/refund to serialize with requests and future verification. */
export async function withdrawRefund(tx:SqlExecutor,id:string,adminId:string,reason:string){
  if(!UUID.test(id))throw invalid();
  const [ref]=await tx<{order_id:string;payment_id:string}>(`SELECT order_id,payment_id FROM refunds WHERE id=$1::uuid`,[id]);
  if(!ref)throw new AppError('NOT_FOUND','환불 요청을 찾을 수 없습니다.');
  await tx(`SELECT id FROM orders WHERE id=$1::uuid FOR UPDATE`,[ref.order_id]);
  await tx(`SELECT id FROM payments WHERE id=$1::uuid FOR UPDATE`,[ref.payment_id]);
  const [row]=await tx<{status:string;pg_executed_by_admin_id:string|null;provider_refund_id:string|null;customer_seats_released_at:Date|null}>(`SELECT status,pg_executed_by_admin_id,provider_refund_id,customer_seats_released_at FROM refunds WHERE id=$1::uuid FOR UPDATE`,[id]);
  if(!row)throw new AppError('NOT_FOUND','환불 요청을 찾을 수 없습니다.');
  if(row.status==='WITHDRAWN')return {id,status:'WITHDRAWN',changed:false};
  if(row.status!=='REQUESTED'||row.pg_executed_by_admin_id!==null||row.provider_refund_id!==null||row.customer_seats_released_at)throw new AppError('INVALID_STATE_TRANSITION','이 환불 요청은 철회할 수 없습니다.');
  await tx(`UPDATE refunds SET status='WITHDRAWN',updated_at=clock_timestamp() WHERE id=$1::uuid RETURNING id`,[id]);
  await tx(`INSERT INTO admin_audit_logs (admin_id,action,target_type,target_id,before_data,after_data,evidence_note) VALUES ($1::uuid,'REFUND_WITHDRAW','REFUND',$2::uuid,'{"status":"REQUESTED"}'::jsonb,'{"status":"WITHDRAWN"}'::jsonb,$3) RETURNING id`,[adminId,id,refundReason(reason)]);
  return {id,status:'WITHDRAWN',changed:true};
}
