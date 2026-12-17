import type {SqlExecutor} from "../db/sql";
import {AppError} from "../lib/errors";
import {UUID,lockOrderForPayment,lockOrderPayments} from "../payments/tx-common";
import {checkReceipt} from "../booking/manual-transfer-evidence";
import {sha256Hex} from "../lib/crypto/hmac";
import {REFUND_POLICY_VERSION} from "../booking/refund-policy";
import {createRefundRequest,parseRefundRequest} from "./refund-request";
import {recordSeatRefundIntake,verifyRecordedSeatIntake} from "./seat-refund-intake";
import {approveRefund} from "./refund-verification";
import {completeManualTestRefund,completeAttestedManualRefund} from "./settlement";
import {appendSettlementEvent} from "../outbox/settlement-event";

const conflict=(reason:string)=>new AppError("INVALID_STATE_TRANSITION","수동 환불 상태와 증빙을 확인해 주세요.",{reason});
/** Internal rehearsal only. Caller must enforce exact isolated environment, CSRF and appropriate admin capabilities
 * in the same transaction before exposing a route. Full seat price and blocked return are the existing Phase 1
 * test baseline, not authorization for a production refund policy. */
export async function prepareManualTestRefund(tx:SqlExecutor,orderId:string,adminId:string,request:unknown,intake:unknown){
 const input=parseRefundRequest(request);
 if(input.refundType!=="SEAT"||!UUID.test(orderId))throw conflict("SEAT_REFUND_REQUIRED");
 const order=await lockOrderForPayment(tx,orderId);
 if(!order)throw conflict("ORDER_NOT_FOUND");
 await lockOrderPayments(tx,orderId);
 const [row]=await tx<{payment_mode:string;refund_policy_version:string|null}>(`SELECT payment_mode,refund_policy_version FROM orders WHERE id=$1::uuid`,[orderId]);
 if(row?.payment_mode!=="MANUAL_TRANSFER"||row.refund_policy_version!==REFUND_POLICY_VERSION)throw conflict("POLICY_NOT_BOUND");
 const refund=await createRefundRequest(tx,orderId,input,adminId,"MANUAL_TRANSFER_TEST");
 await recordSeatRefundIntake(tx,refund.id,adminId,intake);
 return refund;
}
async function lockRefund(tx:SqlExecutor,id:string){
 if(!UUID.test(id))throw conflict("INVALID_ID");
 const [ref]=await tx<{order_id:string}>(`SELECT order_id FROM refunds WHERE id=$1::uuid`,[id]);
 if(!ref||!await lockOrderForPayment(tx,ref.order_id))throw conflict("REFUND_NOT_FOUND");
 await lockOrderPayments(tx,ref.order_id);
 const [r]=await tx<{id:string;payment_id:string;provider:string;status:string;total_amount:string;refund_type:string;provider_refund_id:string|null;pg_executed_by_admin_id:string|null;customer_seats_released_at:Date|null}>(`SELECT id,payment_id,provider,status,total_amount::text,refund_type,provider_refund_id,pg_executed_by_admin_id,customer_seats_released_at FROM refunds WHERE id=$1::uuid FOR UPDATE`,[id]);
 if(!r||r.provider!=="MANUAL_TRANSFER"||r.refund_type!=="SEAT"||r.provider_refund_id!==null||r.pg_executed_by_admin_id!==null)throw conflict("NOT_MANUAL_REFUND");
 return r;
}
/** Reserve one manual operation before an external transfer. An uncertain transfer must be investigated,
 * never repeated automatically. No bank API is called. */
export async function claimManualTestRefund(tx:SqlExecutor,id:string,adminId:string,requireDestination=false){
 const r=await lockRefund(tx,id);
 if(r.status==="VERIFYING"||r.status==="COMPLETED")return {id,status:r.status,changed:false};
 if(r.status!=="REQUESTED")throw conflict("NOT_REQUESTED");
 if(requireDestination){const [dest]=await tx(`SELECT id FROM refunds WHERE id=$1::uuid AND refund_destination_encrypted IS NOT NULL AND customer_seats_released_at IS NOT NULL`,[id]);if(!dest)throw conflict("DESTINATION_REQUIRED");}
 if(!r.customer_seats_released_at)await verifyRecordedSeatIntake(tx,id);
 await approveRefund(tx,id,adminId);
 const [claim]=await tx(`UPDATE refunds SET status='VERIFYING',updated_at=clock_timestamp() WHERE id=$1::uuid AND status='REQUESTED' RETURNING id`,[id]);
 if(!claim)throw conflict("CLAIM_LOST");
 await tx(`INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,after_data) VALUES($1::uuid,'MANUAL_REFUND_CLAIMED','REFUND',$2::uuid,jsonb_build_object('amountWon',$3::text)) RETURNING id`,[adminId,id,r.total_amount]);
 return {id,status:"VERIFYING",changed:true};
}
export interface OutgoingObservation {transactionReference:string;amountWon:number;sentAt:string}
export async function verifyManualTestRefund(tx:SqlExecutor,id:string,adminId:string,accountAlias:string,input:OutgoingObservation){
 const r=await lockRefund(tx,id);
 let checked;try{checked=checkReceipt({accountAlias,transactionReference:input.transactionReference,amountWon:input.amountWon,receivedAt:input.sentAt});}catch{throw conflict("INVALID_OUTGOING_EVIDENCE");}
 if(checked.amount!==BigInt(r.total_amount))throw conflict("AMOUNT_MISMATCH");
 const hash=sha256Hex(checked.accountAlias+":"+checked.transactionReference);
 const [claim]=await tx<{eligible:boolean}>(`SELECT ($2::timestamptz>=created_at AND $2::timestamptz<=clock_timestamp()) AS eligible FROM admin_audit_logs WHERE target_type='REFUND' AND target_id=$1::uuid AND action='MANUAL_REFUND_CLAIMED'`,[id,checked.receivedAt.toISOString()]);
 if(!claim?.eligible)throw conflict("TRANSFER_OUTSIDE_CLAIM");
 if(r.status!=="VERIFYING"&&r.status!=="COMPLETED")throw conflict("NOT_CLAIMED");
 const [existing]=await tx<{reference_hash:string;sent_at:string}>(`SELECT after_data->>'referenceHash' AS reference_hash,after_data->>'sentAt' AS sent_at FROM admin_audit_logs WHERE target_type='REFUND' AND target_id=$1::uuid AND action='MANUAL_REFUND_OUTGOING_VERIFIED'`,[id]);
 if(existing&&(existing.reference_hash!==hash||existing.sent_at!==checked.receivedAt.toISOString()))throw conflict("OUTGOING_EVIDENCE_ALREADY_BOUND");
 if(!existing){
  if(r.status==="COMPLETED")throw conflict("OUTGOING_EVIDENCE_MISSING");
  const inserted=await tx(`INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,after_data) VALUES($1::uuid,'MANUAL_REFUND_OUTGOING_VERIFIED','REFUND',$2::uuid,jsonb_build_object('referenceHash',$3::text,'amountWon',$4::text,'paymentId',$5::text,'sentAt',$6::text)) ON CONFLICT DO NOTHING RETURNING id`,[adminId,id,hash,r.total_amount,r.payment_id,checked.receivedAt.toISOString()]);
  if(inserted.length!==1)throw conflict("OUTGOING_REFERENCE_ALREADY_USED");
 }
 return completeManualTestRefund(tx,id,adminId,hash,appendSettlementEvent);
}

/** Operator confirmation, not independent bank evidence. Never fabricates a reference or transfer time. */
export async function attestManualRefund(tx:SqlExecutor,id:string,adminId:string){
 const r=await lockRefund(tx,id);
 if(!r.customer_seats_released_at||!["VERIFYING","COMPLETED"].includes(r.status))throw conflict("NOT_CLAIMED");
 const [claim]=await tx(`SELECT id FROM admin_audit_logs WHERE target_type='REFUND' AND target_id=$1::uuid AND action='MANUAL_REFUND_CLAIMED'`,[id]);if(!claim)throw conflict("NOT_CLAIMED");
 const [prior]=await tx(`SELECT id FROM admin_audit_logs WHERE target_type='REFUND' AND target_id=$1::uuid AND action='MANUAL_REFUND_PAYOUT_ATTESTED'`,[id]);
 if(!prior){
  if(r.status!=="VERIFYING")throw conflict("REFUND_ALREADY_COMPLETED");
  const [dest]=await tx(`SELECT id FROM refunds WHERE id=$1::uuid AND refund_destination_encrypted IS NOT NULL`,[id]);if(!dest)throw conflict("DESTINATION_REQUIRED");
  await tx(`INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,after_data) VALUES($1::uuid,'MANUAL_REFUND_PAYOUT_ATTESTED','REFUND',$2::uuid,jsonb_build_object('amountWon',$3::text,'paymentId',$4::text)) RETURNING id`,[adminId,id,r.total_amount,r.payment_id]);
 }
 return completeAttestedManualRefund(tx,id,adminId,appendSettlementEvent);
}
