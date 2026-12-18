import {randomUUID} from "node:crypto";
import type {SqlExecutor} from "../db/sql";
import {AppError} from "../lib/errors";
import {sha256Hex} from "../lib/crypto/hmac";
import {lockOrderForPayment,lockOrderPayments,UUID} from "../payments/tx-common";
import {lockSeatsSorted} from "./locks";
import {finalizeLockedSale} from "../payments/finalize-locked-sale";
import {checkReceipt,decideReceipt,type ReceiptObservation,type ReceiptDecision} from "./manual-transfer-evidence";
import {runBookingTx,type BookingTxDeps} from "./tx";
import {readAmountReview} from "./manual-receipt-amount-review";

interface ReceiptRow{id:string;account_alias:string;reference_hash:string;amount:bigint;received_at:Date}
async function requireActiveActor(tx:SqlExecutor,adminId:string){
 if(!UUID.test(adminId))throw new AppError("VALIDATION_FAILED","관리자를 확인할 수 없습니다.");
 const [admin]=await tx<{id:string}>(`SELECT id FROM admins WHERE id=$1::uuid AND is_active=true FOR SHARE`,[adminId]);
 if(!admin)throw new AppError("NOT_FOUND","관리자를 확인할 수 없습니다.");
}
/** Internal domain operation, caller must enforce the dedicated admin capability and CSRF in the same transaction.
 * accountAlias must be a configured receiving account identifier, not freely supplied by the browser.
 * transactionReference must be a genuine stable bank transaction reference; ambiguous transactions stay unapproved. */
export async function recordBankReceiptInTx(tx:SqlExecutor,adminId:string,input:ReceiptObservation){
 await requireActiveActor(tx,adminId);
 let checked;try{checked=checkReceipt(input);}catch{throw new AppError("VALIDATION_FAILED","입금 증빙을 확인해 주세요.");}
 const hash=sha256Hex(checked.transactionReference);
 const [created]=await tx<ReceiptRow>(`INSERT INTO bank_receipts(account_alias,reference_hash,amount,received_at,verified_by_admin_id,created_at)
 SELECT $1,$2,$3::bigint,$4::timestamptz,$5::uuid,clock_timestamp() WHERE $4::timestamptz<=clock_timestamp()
 ON CONFLICT(account_alias,reference_hash) DO NOTHING RETURNING id,account_alias,reference_hash,amount,received_at`,[checked.accountAlias,hash,checked.amount.toString(),checked.receivedAt.toISOString(),adminId]);
 const [existing]=created?[created]:await tx<ReceiptRow>(`SELECT id,account_alias,reference_hash,amount,received_at FROM bank_receipts WHERE account_alias=$1 AND reference_hash=$2`,[checked.accountAlias,hash]);
 if(!existing||BigInt(existing.amount)!==checked.amount||existing.received_at.getTime()!==checked.receivedAt.getTime())throw new AppError("INVALID_STATE_TRANSITION","기존 거래 기록과 일치하지 않거나 입금 시각이 잘못되었습니다.");
 if(created)await tx(`INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,after_data) VALUES($1::uuid,'BANK_RECEIPT_RECORDED','BANK_RECEIPT',$2::uuid,jsonb_build_object('amount',$3::text)) RETURNING id`,[adminId,existing.id,checked.amount.toString()]);
 return {receiptId:existing.id,changed:!!created};
}
export type ManualApproval={kind:"sold";orderId:string;paymentId:string;tickets:{id:string;ticketNumber:string;orderItemId:string}[]}|{kind:"already_applied";orderId:string;paymentId:string}|{kind:"exception";orderId:string;receiptId:string;reason:ReceiptDecision|"RECEIPT_ALLOCATED"|"ACCOUNT_MISMATCH"|"RECEIPT_REVIEW_OTHER_ORDER"|"RECEIPT_RETURN_CLAIMED"|"ATTESTED_ORDER_REVIEW"|"REVIEW_ONLY"};
/** Caller must enforce a dedicated admin capability in the SAME transaction. No HTTP exposure yet.
 * Lock order: authenticated admin -> quota -> order -> payment -> receipt -> seats -> holds. */
export async function approveBankReceiptInTx(tx:SqlExecutor,adminId:string,orderId:string,receiptId:string,expectedAccountAlias:string,recordOnly=false):Promise<ManualApproval>{
 if(!UUID.test(orderId)||!UUID.test(receiptId))throw new AppError("VALIDATION_FAILED","주문과 입금 기록을 확인해 주세요.");
 await requireActiveActor(tx,adminId);
 const locked=await lockOrderForPayment(tx,orderId);if(!locked)throw new AppError("NOT_FOUND","주문을 찾을 수 없습니다.");
 const [o]=await tx<{payment_mode:string;deposit_due_at:Date;created_at:Date;hold_expires_at:Date;deposit_reported_at:Date|null}>(`SELECT payment_mode,deposit_due_at,created_at,hold_expires_at,deposit_reported_at FROM orders WHERE id=$1::uuid`,[orderId]);
 if(o.payment_mode!=="MANUAL_TRANSFER")throw new AppError("INVALID_STATE_TRANSITION","계좌이체 주문이 아닙니다.");
 const payments=await lockOrderPayments(tx,orderId);
 if(await readAmountReview(tx,orderId))throw new AppError("INVALID_STATE_TRANSITION","관리자 누적 입금 기록을 먼저 확인해 주세요.");
 const [r]=await tx<ReceiptRow>(`SELECT id,account_alias,reference_hash,amount,received_at FROM bank_receipts WHERE id=$1::uuid FOR UPDATE`,[receiptId]);
 if(!r)throw new AppError("NOT_FOUND","입금 기록을 찾을 수 없습니다.");
 const exception=(reason:Extract<ManualApproval,{kind:"exception"}>["reason"]):ManualApproval=>({kind:"exception",orderId,receiptId,reason});
 if(r.account_alias!==expectedAccountAlias)return exception("ACCOUNT_MISMATCH");
 const [used]=await tx<{id:string;order_id:string}>(`SELECT id,order_id FROM payments WHERE bank_receipt_id=$1::uuid`,[receiptId]);
 if(used)return used.order_id===orderId?{kind:"already_applied",orderId,paymentId:used.id}:exception("RECEIPT_ALLOCATED");
 if((await tx(`SELECT id FROM admin_audit_logs WHERE target_type='BANK_RECEIPT' AND target_id=$1::uuid AND action='BANK_EXCEPTION_RETURN_CLAIMED'`,[receiptId])).length)return exception("RECEIPT_RETURN_CLAIMED");
 // The receipt row is locked, so concurrent confirmation attempts cannot bypass this association check.
 const priorOther=await tx<{id:string}>(`SELECT id FROM admin_audit_logs WHERE target_type='ORDER' AND action='BANK_RECEIPT_REVIEW_REQUIRED' AND after_data->>'receiptId'=$1 AND target_id<>$2::uuid LIMIT 1`,[receiptId,orderId]);
 if(priorOther.length)return exception("RECEIPT_REVIEW_OTHER_ORDER");
 if(payments.length){if((await tx(`SELECT id FROM payments WHERE order_id=$1::uuid AND manual_attestation_id IS NOT NULL`,[orderId])).length)return exception("ATTESTED_ORDER_REVIEW");return exception("ALREADY_PAID");}
 const items=await tx<{id:string;session_seat_id:string;price:bigint}>(`SELECT id,session_seat_id,price FROM order_items WHERE order_id=$1::uuid ORDER BY session_seat_id`,[orderId]);
 const seats=items.length?await lockSeatsSorted(tx,items.map(x=>x.session_seat_id)):[];
 const holds=await tx<{id:string;order_item_id:string;session_seat_id:string;status:string}>(`SELECT id,order_item_id,session_seat_id,status FROM seat_holds WHERE order_id=$1::uuid AND status IN ('ACTIVE','CONFIRMING') ORDER BY id FOR UPDATE`,[orderId]);
 const [clock]=await tx<{at:Date;protected:boolean;timely:boolean}>(`WITH t AS MATERIALIZED(SELECT clock_timestamp() AS now) SELECT t.now AS at,(o.deposit_reported_at IS NOT NULL OR t.now<o.hold_expires_at) AS protected,($2::timestamptz>=o.created_at AND $2::timestamptz<o.deposit_due_at AND $2::timestamptz<=t.now) AS timely FROM orders o CROSS JOIN t WHERE o.id=$1::uuid`,[orderId,r.received_at.toISOString()]);
 const ownsAll=clock.protected&&items.length>0&&seats.length===items.length&&holds.length===items.length&&items.reduce((n,i)=>n+BigInt(i.price),BigInt(0))===locked.snapshot.totalAmount&&seats.every(s=>s.status==="AVAILABLE"&&s.showSessionId===locked.showSessionId&&s.soldOrderItemId===null)&&items.every(i=>holds.some(h=>h.order_item_id===i.id&&h.session_seat_id===i.session_seat_id&&h.status===(o.deposit_reported_at?"CONFIRMING":"ACTIVE")));
 const decision=decideReceipt({accountAlias:r.account_alias,transactionReference:"internal",amount:BigInt(r.amount),receivedAt:r.received_at},{status:locked.snapshot.status,total:locked.snapshot.totalAmount,createdAt:o.created_at,depositDueAt:o.deposit_due_at,dbNow:clock.at,ownsAllSeats:ownsAll});
 if(decision!=="NORMAL")return exception(decision);
 if(!clock.timely)return exception("LATE");
 if(recordOnly)return exception("REVIEW_ONLY");
 if(!o.deposit_reported_at){
 const changed=await tx<{id:string}>(`UPDATE seat_holds SET status='CONFIRMING',updated_at=clock_timestamp() WHERE order_id=$1::uuid AND status='ACTIVE' RETURNING id`,[orderId]);
 if(changed.length!==holds.length)throw new Error("manual settlement hold set changed");
 }
 const paymentId=randomUUID();
 return finalizeLockedSale(tx,{orderId,orderStatus:locked.snapshot.status,orderNumber:locked.orderNumber,totalAmount:locked.snapshot.totalAmount,paymentId,seats:items.map(i=>({id:i.session_seat_id,soldOrderItemId:i.id})),holds,ticketsFor:items.map(i=>({orderItemId:i.id,sessionSeatId:i.session_seat_id})),source:"ADMIN",recordPrimary:async()=>{
 const [p]=await tx<{id:string}>(`INSERT INTO payments(id,order_id,provider,merchant_payment_ref,bank_receipt_id,status,role,method_type,requested_method_type,requested_amount,approved_amount,approved_at,checkout_expires_at)
 SELECT $1::uuid,o.id,'MANUAL_TRANSFER',$2,$3::uuid,'SUCCEEDED','PRIMARY','BANK_TRANSFER','BANK_TRANSFER',o.total_amount,o.total_amount,r.received_at,o.hold_expires_at FROM orders o JOIN bank_receipts r ON r.id=$3::uuid WHERE o.id=$4::uuid RETURNING id`,[paymentId,"bank-"+paymentId,receiptId,orderId]);
 if(!p)throw new Error("bank payment write failed");
 await tx(`INSERT INTO payment_status_logs(payment_id,from_status,to_status,source,note) VALUES($1::uuid,NULL,'SUCCEEDED','ADMIN','verified bank receipt') RETURNING id`,[paymentId]);
 await tx(`INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,after_data) VALUES($1::uuid,'BANK_RECEIPT_APPROVED','ORDER',$2::uuid,jsonb_build_object('receiptId',$3::text,'paymentId',$4::text)) RETURNING id`,[adminId,orderId,receiptId,paymentId]);
 }});
}
// For tests and internal jobs only; future HTTP handler must authorize inside the transaction, not use these wrappers alone.
export const recordBankReceipt=(deps:BookingTxDeps,adminId:string,input:ReceiptObservation)=>runBookingTx(deps,{name:"transfer.receipt.record",fn:tx=>recordBankReceiptInTx(tx,adminId,input)});
export const approveBankReceipt=(deps:BookingTxDeps,adminId:string,orderId:string,receiptId:string,accountAlias:string)=>runBookingTx(deps,{name:"transfer.receipt.approve",fn:tx=>approveBankReceiptInTx(tx,adminId,orderId,receiptId,accountAlias)});

/** One operator action, same transaction. Acquire order/payment locks before inserting
 * the receipt so the established quota -> order -> payment -> receipt lock order is preserved.
 * Exceptions keep the observed receipt and an auditable order association, but never issue tickets. */
export async function confirmBankReceiptInTx(tx:SqlExecutor,adminId:string,orderId:string,input:ReceiptObservation,recordOnly=false):Promise<ManualApproval>{
 await requireActiveActor(tx,adminId);
 if(!UUID.test(orderId))throw new AppError("VALIDATION_FAILED","주문을 확인해 주세요.");
 const locked=await lockOrderForPayment(tx,orderId);
 if(!locked)throw new AppError("NOT_FOUND","주문을 찾을 수 없습니다.");
 const [o]=await tx<{payment_mode:string}>("SELECT payment_mode FROM orders WHERE id=$1::uuid",[orderId]);
 if(o?.payment_mode!=="MANUAL_TRANSFER")throw new AppError("INVALID_STATE_TRANSITION","계좌이체 주문이 아닙니다.");
 await lockOrderPayments(tx,orderId);
 const receipt=await recordBankReceiptInTx(tx,adminId,input);
 const result=await approveBankReceiptInTx(tx,adminId,orderId,receipt.receiptId,input.accountAlias,recordOnly);
 if(result.kind==="exception"){
   // A claimed outgoing return is already bound to one order. A later attempt to reuse
   // the receipt must not create a new financial association that strands that return.
   // Still preserve the attempted reuse in the audit ledger, separately from associations.
   const action=result.reason==="RECEIPT_RETURN_CLAIMED"?"BANK_RECEIPT_RETURN_CONFLICT":"BANK_RECEIPT_REVIEW_REQUIRED";
   await tx(`INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,after_data)
   SELECT $1::uuid,$5::text,'ORDER',$2::uuid,jsonb_build_object('receiptId',$3::text,'reason',$4::text)
   WHERE NOT EXISTS(SELECT 1 FROM admin_audit_logs WHERE action=$5::text AND target_id=$2::uuid AND after_data->>'receiptId'=$3::text AND after_data->>'reason'=$4::text) RETURNING id`,[adminId,orderId,receipt.receiptId,result.reason,action]);
 }
 return result;
}
export const confirmBankReceipt=(deps:BookingTxDeps,adminId:string,orderId:string,input:ReceiptObservation)=>runBookingTx(deps,{name:"transfer.receipt.confirm",fn:tx=>confirmBankReceiptInTx(tx,adminId,orderId,input)});

/** Human confirmation is distinct from bank observation; no invented reference/time. Isolated test only. */
export async function attestManualReceiptInTx(tx:SqlExecutor,adminId:string,orderId:string,accountAlias:string,expectedAmount:number,reviewId?:string){
 const conflict=()=>new AppError("INVALID_STATE_TRANSITION","현재 주문을 간편 승인할 수 없습니다. 입금 내역과 주문 상태를 다시 확인해 주세요.");
 if(!UUID.test(orderId)||!/^[A-Za-z0-9_-]{1,40}$/.test(accountAlias)||!Number.isSafeInteger(expectedAmount)||expectedAmount<=0)throw conflict();
 await requireActiveActor(tx,adminId);
 const locked=await lockOrderForPayment(tx,orderId);if(!locked)throw new AppError("NOT_FOUND","주문을 찾을 수 없습니다.");
 const [o]=await tx<{payment_mode:string;deposit_reported_at:Date|null}>(`SELECT payment_mode,deposit_reported_at FROM orders WHERE id=$1::uuid`,[orderId]);
 if(o?.payment_mode!=="MANUAL_TRANSFER"||locked.snapshot.totalAmount!==BigInt(expectedAmount))throw conflict();
 const payments=await lockOrderPayments(tx,orderId);
 const [prior]=await tx<{id:string}>(`SELECT p.id FROM payments p JOIN manual_payment_attestations a ON a.id=p.manual_attestation_id WHERE p.order_id=$1::uuid AND a.account_alias=$2`,[orderId,accountAlias]);
 if(prior)return {kind:"already_applied" as const,orderId,paymentId:prior.id};
 const review=await readAmountReview(tx,orderId);
 if(review?(review.id!==reviewId||BigInt(review.amountWon)-BigInt(review.returnedWon)!==BigInt(expectedAmount)||BigInt(review.returnPendingWon)!==BigInt(0)):reviewId!==undefined)throw conflict();
 if(locked.snapshot.status!=="PENDING"||payments.length||(await tx(`SELECT id FROM admin_audit_logs WHERE target_type='ORDER' AND target_id=$1::uuid AND action IN ('BANK_RECEIPT_REVIEW_REQUIRED','BANK_RECEIPT_RETURN_CONFLICT','MANUAL_TRANSFER_REQUEST_RECEIVED') LIMIT 1`,[orderId])).length)throw conflict();
 const items=await tx<{id:string;session_seat_id:string;price:bigint}>(`SELECT id,session_seat_id,price FROM order_items WHERE order_id=$1::uuid ORDER BY session_seat_id`,[orderId]);
 const seats=items.length?await lockSeatsSorted(tx,items.map(i=>i.session_seat_id)):[];
 const holds=await tx<{id:string;order_item_id:string;session_seat_id:string;status:string}>(`SELECT id,order_item_id,session_seat_id,status FROM seat_holds WHERE order_id=$1::uuid AND status IN ('ACTIVE','CONFIRMING') ORDER BY id FOR UPDATE`,[orderId]);
 const [clock]=await tx<{protected:boolean}>(`SELECT (deposit_reported_at IS NOT NULL OR clock_timestamp()<hold_expires_at) AS protected FROM orders WHERE id=$1::uuid`,[orderId]);
 if(!clock?.protected||!items.length||seats.length!==items.length||holds.length!==items.length||items.reduce((n,i)=>n+BigInt(i.price),BigInt(0))!==locked.snapshot.totalAmount||!seats.every(s=>s.status==="AVAILABLE"&&s.showSessionId===locked.showSessionId&&s.soldOrderItemId===null)||!items.every(i=>holds.some(h=>h.order_item_id===i.id&&h.session_seat_id===i.session_seat_id&&h.status===(o.deposit_reported_at?"CONFIRMING":"ACTIVE"))))throw conflict();
 if(!o.deposit_reported_at){
  const changed=await tx(`UPDATE seat_holds SET status='CONFIRMING',updated_at=clock_timestamp() WHERE order_id=$1::uuid AND status='ACTIVE' RETURNING id`,[orderId]);if(changed.length!==holds.length)throw conflict();
 }
 const [a]=await tx<{id:string}>(`INSERT INTO manual_payment_attestations(order_id,account_alias,amount,approved_by_admin_id,assertion) SELECT id,$2,total_amount,$3::uuid,'MATCHED_TIMELY_UNUSED_DEPOSIT' FROM orders WHERE id=$1::uuid AND status='PENDING' AND (deposit_reported_at IS NOT NULL OR clock_timestamp()<hold_expires_at) RETURNING id`,[orderId,accountAlias,adminId]);if(!a)throw conflict();
 const paymentId=randomUUID();
 return finalizeLockedSale(tx,{orderId,orderStatus:locked.snapshot.status,orderNumber:locked.orderNumber,totalAmount:locked.snapshot.totalAmount,paymentId,seats:items.map(i=>({id:i.session_seat_id,soldOrderItemId:i.id})),holds,ticketsFor:items.map(i=>({orderItemId:i.id,sessionSeatId:i.session_seat_id})),source:"ADMIN",recordPrimary:async()=>{
 const [p]=await tx(`INSERT INTO payments(id,order_id,provider,merchant_payment_ref,manual_attestation_id,status,role,method_type,requested_method_type,requested_amount,approved_amount,approved_at,checkout_expires_at)
 SELECT $1::uuid,o.id,'MANUAL_TRANSFER',$2,a.id,'SUCCEEDED','PRIMARY','BANK_TRANSFER','BANK_TRANSFER',o.total_amount,a.amount,a.approved_at,o.hold_expires_at FROM orders o JOIN manual_payment_attestations a ON a.order_id=o.id WHERE o.id=$3::uuid RETURNING id`,[paymentId,"attest-"+paymentId,orderId]);if(!p)throw conflict();
 await tx(`INSERT INTO payment_status_logs(payment_id,from_status,to_status,source,note) VALUES($1::uuid,NULL,'SUCCEEDED','ADMIN','operator attestation') RETURNING id`,[paymentId]);
 await tx(`INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,after_data) VALUES($1::uuid,'MANUAL_RECEIPT_ATTESTED','ORDER',$2::uuid,jsonb_build_object('attestationId',$3::text,'paymentId',$4::text,'amountWon',$5::text,'assertion','MATCHED_TIMELY_UNUSED_DEPOSIT')) RETURNING id`,[adminId,orderId,a.id,paymentId,String(expectedAmount)]);
 }});
}
