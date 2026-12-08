import type {SqlExecutor} from "../db/sql";
import {AppError} from "../lib/errors";
import {UUID,lockOrderForPayment,lockOrderPayments} from "../payments/tx-common";
import {checkReceipt} from "../booking/manual-transfer-evidence";
import {sha256Hex} from "../lib/crypto/hmac";

const conflict=(reason:string)=>new AppError("INVALID_STATE_TRANSITION","예외 입금의 반환 조건을 확인해 주세요.",{reason});
/** Rehearsal only. Never turn an unallocated deposit into a successful payment or alter tickets.
 * Caller authorizes financial operator in same transaction. Disputed associations remain blocked. */
async function lockReceipt(tx:SqlExecutor,orderId:string,receiptId:string,alias:string){
 if(!UUID.test(orderId)||!UUID.test(receiptId))throw conflict("INVALID_ID");
 const o=await lockOrderForPayment(tx,orderId);if(!o)throw conflict("ORDER_NOT_FOUND");
 await lockOrderPayments(tx,orderId);
 const [mode]=await tx<{payment_mode:string}>(`SELECT payment_mode FROM orders WHERE id=$1::uuid`,[orderId]);
 if(mode?.payment_mode!=="MANUAL_TRANSFER"||!["PAID","REFUNDED","EXPIRED","CANCELED","UNFULFILLED"].includes(o.snapshot.status))throw conflict("ORDER_NOT_CLOSED");
 const [r]=await tx<{id:string;amount:string;account_alias:string}>(`SELECT id,amount::text,account_alias FROM bank_receipts WHERE id=$1::uuid FOR UPDATE`,[receiptId]);
 if(!r||r.account_alias!==alias)throw conflict("ACCOUNT_MISMATCH");
 const links=await tx<{target_id:string}>(`SELECT DISTINCT target_id FROM admin_audit_logs WHERE target_type='ORDER' AND action='BANK_RECEIPT_REVIEW_REQUIRED' AND after_data->>'receiptId'=$1`,[receiptId]);
 if(links.length!==1||links[0].target_id!==orderId)throw conflict("AMBIGUOUS_ORDER_ASSOCIATION");
 if((await tx(`SELECT id FROM payments WHERE bank_receipt_id=$1::uuid`,[receiptId])).length)throw conflict("RECEIPT_ALLOCATED");
 if((await tx(`SELECT id FROM payments WHERE order_id=$1::uuid AND manual_attestation_id IS NOT NULL`,[orderId])).length)throw conflict("ATTESTED_ORDER_REVIEW");
 return r;
}
async function fact(tx:SqlExecutor,id:string,action:string){
 return (await tx<{order_id:string;amount:string;hash:string|null;sent_at:string|null}>(`SELECT after_data->>'orderId' AS order_id,after_data->>'amountWon' AS amount,after_data->>'referenceHash' AS hash,after_data->>'sentAt' AS sent_at FROM admin_audit_logs WHERE target_type='BANK_RECEIPT' AND target_id=$1::uuid AND action=$2`,[id,action]))[0];
}
export async function claimExceptionReturn(tx:SqlExecutor,adminId:string,orderId:string,receiptId:string,alias:string){
 const r=await lockReceipt(tx,orderId,receiptId,alias);
 const prior=await fact(tx,receiptId,"BANK_EXCEPTION_RETURN_CLAIMED");
 if(prior){if(prior.order_id!==orderId||prior.amount!==r.amount)throw conflict("CLAIM_MISMATCH");return {status:await fact(tx,receiptId,"BANK_EXCEPTION_RETURN_VERIFIED")?"COMPLETED":"VERIFYING",changed:false};}
 await tx(`INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,after_data) VALUES($1::uuid,'BANK_EXCEPTION_RETURN_CLAIMED','BANK_RECEIPT',$2::uuid,jsonb_build_object('orderId',$3::text,'amountWon',$4::text)) RETURNING id`,[adminId,receiptId,orderId,r.amount]);
 return {status:"VERIFYING",changed:true};
}
export async function verifyExceptionReturn(tx:SqlExecutor,adminId:string,orderId:string,receiptId:string,alias:string,input:{transactionReference:string;amountWon:number;sentAt:string}){
 const r=await lockReceipt(tx,orderId,receiptId,alias);
 const claim=await fact(tx,receiptId,"BANK_EXCEPTION_RETURN_CLAIMED");if(!claim||claim.order_id!==orderId||claim.amount!==r.amount)throw conflict("NOT_CLAIMED");
 let checked;try{checked=checkReceipt({accountAlias:alias,transactionReference:input.transactionReference,amountWon:input.amountWon,receivedAt:input.sentAt});}catch{throw conflict("INVALID_EVIDENCE");}
 if(checked.amount!==BigInt(r.amount))throw conflict("AMOUNT_MISMATCH");
 const hash=sha256Hex(alias+":"+checked.transactionReference),sentAt=checked.receivedAt.toISOString();
 const [valid]=await tx<{ok:boolean}>(`SELECT ($2::timestamptz>=created_at AND $2::timestamptz<=clock_timestamp()) AS ok FROM admin_audit_logs WHERE target_type='BANK_RECEIPT' AND target_id=$1::uuid AND action='BANK_EXCEPTION_RETURN_CLAIMED'`,[receiptId,sentAt]);
 if(!valid?.ok)throw conflict("TRANSFER_OUTSIDE_CLAIM");
 const prior=await fact(tx,receiptId,"BANK_EXCEPTION_RETURN_VERIFIED");
 if(prior){if(prior.hash!==hash||prior.sent_at!==sentAt||prior.order_id!==orderId||prior.amount!==r.amount)throw conflict("EVIDENCE_ALREADY_BOUND");return {status:"COMPLETED",changed:false};}
 const inserted=await tx(`INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,after_data) VALUES($1::uuid,'BANK_EXCEPTION_RETURN_VERIFIED','BANK_RECEIPT',$2::uuid,jsonb_build_object('orderId',$3::text,'amountWon',$4::text,'referenceHash',$5::text,'sentAt',$6::text)) ON CONFLICT DO NOTHING RETURNING id`,[adminId,receiptId,orderId,r.amount,hash,sentAt]);
 if(inserted.length!==1)throw conflict("OUTGOING_REFERENCE_ALREADY_USED");
 return {status:"COMPLETED",changed:true};
}
