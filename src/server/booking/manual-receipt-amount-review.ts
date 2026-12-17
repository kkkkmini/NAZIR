import type {SqlExecutor} from "../db/sql";
import {AppError} from "../lib/errors";
import {UUID,lockOrderForPayment,lockOrderPayments} from "../payments/tx-common";
export type AmountReview={id:string;amountWon:string;returnedWon:string;returnPendingWon:string;revision:number;recordedAt:Date};
export type AmountReviewInput={orderId:string;expectedId:string|null;action:"record"|"correct";amountWon:number}|{orderId:string;expectedId:string;action:"claim_return"|"verify_return"};
const invalid=()=>new AppError("VALIDATION_FAILED","확인한 입금액을 입력해 주세요.");
const conflict=()=>new AppError("INVALID_STATE_TRANSITION","입금 기록 또는 주문 상태가 변경되었습니다. 다시 확인해 주세요.");
export function parseAmountReview(raw:unknown):AmountReviewInput{
 if(!raw||typeof raw!=="object"||Array.isArray(raw))throw invalid();
 const x=raw as Record<string,unknown>,keys=Object.keys(x).sort().join(",");
 const {orderId,expectedId,action,amountWon}=x;
 if(typeof orderId!=="string"||!UUID.test(orderId)||!(expectedId===null||(typeof expectedId==="string"&&UUID.test(expectedId))))throw invalid();
 if((action==="record"||action==="correct")&&keys==="action,amountWon,expectedId,orderId"&&typeof amountWon==="number"&&Number.isSafeInteger(amountWon)&&amountWon>=0)return {orderId,expectedId,action,amountWon};
 if((action==="claim_return"||action==="verify_return")&&keys==="action,expectedId,orderId"&&typeof expectedId==="string")return {orderId,expectedId,action};
 throw invalid();
}
export async function readAmountReview(tx:SqlExecutor,orderId:string):Promise<AmountReview|null>{
 const [r]=await tx<AmountReview>(`SELECT id,after_data->>'amountWon' AS "amountWon",after_data->>'returnedWon' AS "returnedWon",after_data->>'returnPendingWon' AS "returnPendingWon",(after_data->>'revision')::int AS revision,created_at AS "recordedAt"
 FROM admin_audit_logs WHERE target_type='ORDER' AND target_id=$1::uuid AND action='MANUAL_RECEIPT_AMOUNT_REVIEWED' ORDER BY (after_data->>'revision')::int DESC LIMIT 1`,[orderId]);
 return r??null;
}
/** Immutable operator observations, not bank receipts, with order lock and revision checks. */
export async function saveAmountReview(tx:SqlExecutor,adminId:string,raw:unknown){
 const input=parseAmountReview(raw),orderId=input.orderId,locked=await lockOrderForPayment(tx,orderId),zero=BigInt(0);
 if(!locked)throw new AppError("NOT_FOUND","주문을 찾을 수 없습니다.");
 const [o]=await tx<{payment_mode:string}>(`SELECT payment_mode FROM orders WHERE id=$1::uuid`,[orderId]);
 const status=locked.snapshot.status;
 if(o?.payment_mode!=="MANUAL_TRANSFER"||!["PENDING","PAID","REFUNDED","EXPIRED","CANCELED","UNFULFILLED"].includes(status))throw conflict();
 await lockOrderPayments(tx,orderId);
 if((await tx(`SELECT id FROM admin_audit_logs WHERE target_type='ORDER' AND target_id=$1::uuid AND action IN ('BANK_RECEIPT_REVIEW_REQUIRED','BANK_RECEIPT_RETURN_CONFLICT') LIMIT 1`,[orderId])).length)throw conflict();
 const [p]=await tx<{amount:string}>(`SELECT coalesce(sum(approved_amount),0)::text AS amount FROM payments WHERE order_id=$1::uuid AND provider='MANUAL_TRANSFER' AND status='SUCCEEDED' AND role='PRIMARY'`,[orderId]);
 const allocated=BigInt(p?.amount??"0"),prior=await readAmountReview(tx,orderId);
 if((prior?.id??null)!==input.expectedId)throw conflict();
 let amount=BigInt(prior?.amountWon??allocated),returned=BigInt(prior?.returnedWon??0),pending=BigInt(prior?.returnPendingWon??0);
 const target=status==="PENDING"?locked.snapshot.totalAmount:allocated;
 if(input.action==="record"||input.action==="correct"){
  if(pending>zero||BigInt(input.amountWon)<returned+allocated)throw conflict();
  if(input.action==="record"&&BigInt(input.amountWon)<amount)throw conflict();
  if(input.action==="correct"&&(!prior||BigInt(input.amountWon)>=amount))throw conflict();
  if(prior&&amount===BigInt(input.amountWon))return prior;
  amount=BigInt(input.amountWon);
 }else if(input.action==="claim_return"){
  if(pending>zero||amount-returned<=target)throw conflict();
  pending=amount-returned-target;
 }else{
  if(pending<=zero||returned+pending+allocated>amount)throw conflict();
  returned+=pending;pending=zero;
 }
 const revision=(prior?.revision??0)+1;
 const [saved]=await tx<AmountReview>(`INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,after_data) VALUES($1::uuid,'MANUAL_RECEIPT_AMOUNT_REVIEWED','ORDER',$2::uuid,jsonb_build_object('amountWon',$3::text,'returnedWon',$4::text,'returnPendingWon',$5::text,'revision',$6::int,'operation',$7::text,'previousId',$8::text)) RETURNING id,after_data->>'amountWon' AS "amountWon",after_data->>'returnedWon' AS "returnedWon",after_data->>'returnPendingWon' AS "returnPendingWon",(after_data->>'revision')::int AS revision,created_at AS "recordedAt"`,[adminId,orderId,String(amount),String(returned),String(pending),revision,input.action,input.expectedId]);
 if(!saved)throw new Error("amount review not persisted");
 return saved;
}
