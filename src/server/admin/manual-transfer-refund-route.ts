import type {SqlExecutor} from "../db/sql";
import {AppError} from "../lib/errors";
import {isValidToken} from "../lib/cookies";
import {UUID,lockOrderForPayment,lockOrderPayments} from "../payments/tx-common";
import {requireAdminInTx} from "./session-store";
import {csrf,failure,limitedText,response,token,unauthorized,unavailable} from "./auth-route";
import type {TransferAdminDeps} from "./manual-transfer-route";
import {prepareManualTestRefund,claimManualTestRefund,verifyManualTestRefund,attestManualRefund} from "./manual-transfer-refund";
import {parseSeatRefundIntake} from "./seat-refund-intake";
import {RefundLimitError,withdrawRefund,refundReason} from "./refund-request";
import {cancelAdminBooking} from "../booking/customer-refund";
import {acquireIdempotency,completeIdempotency,idempotencyKeyHash,parseIdempotencyKey,requestHash} from "../booking/idempotency";
import {sha256Hex,signVersioned} from "../lib/crypto/hmac";
import {decryptPii,encryptPii} from "../lib/crypto/pii";

const invalid=()=>new AppError("VALIDATION_FAILED","환불 요청 형식을 확인해 주세요.");
function uuid(value:unknown){if(typeof value!=="string"||!UUID.test(value))throw invalid();return value.toLowerCase();}
function parseDestination(value:unknown){
 if(!value||typeof value!=="object"||Array.isArray(value))throw invalid();
 const o=value as Record<string,unknown>;
  const bank=typeof o.bank==="string"?o.bank.trim():"",accountHolder=typeof o.accountHolder==="string"?o.accountHolder.trim():"",accountNumber=typeof o.accountNumber==="string"&&/^[0-9 -]+$/.test(o.accountNumber)?o.accountNumber.replace(/[ -]/g,""):"";
  if(!bank||bank.length>40||!accountHolder||accountHolder.length>60||!/^\d{6,20}$/.test(accountNumber)||/[\x00-\x1f]/.test(bank+accountHolder))throw invalid();
 return {bank,accountHolder,accountNumber};
}
export function parseManualRefundAction(value:unknown){
 if(!value||typeof value!=="object"||Array.isArray(value))throw invalid();
 const o=value as Record<string,unknown>,keys=Object.keys(o).sort().join(",");
 const orderId=uuid(o.orderId);
 if(o.action==="cancel"){
  if(!["action,orderId,orderItemIds,reason","action,destination,orderId,orderItemIds,reason"].includes(keys)||!Array.isArray(o.orderItemIds)||o.orderItemIds.length<1||o.orderItemIds.length>10)throw invalid();
  const itemIds=o.orderItemIds.map(uuid).sort();if(new Set(itemIds).size!==itemIds.length)throw invalid();
  if(o.destination!==undefined&&(!o.destination||typeof o.destination!=="object"||Object.keys(o.destination).sort().join(",")!=="accountHolder,accountNumber,bank"))throw invalid();
  return {action:"cancel" as const,orderId,itemIds,reason:refundReason(o.reason),...(o.destination!==undefined?{destination:parseDestination(o.destination)}:{})};
 }
 if(o.action==="prepare"){
  if(keys!=="action,intake,orderId,orderItemIds"||!Array.isArray(o.orderItemIds)||o.orderItemIds.length<1||o.orderItemIds.length>10)throw invalid();
  const itemIds=o.orderItemIds.map(uuid).sort();if(new Set(itemIds).size!==itemIds.length)throw invalid();
  return {action:"prepare" as const,orderId,itemIds,intake:parseSeatRefundIntake(o.intake)};
 }
 const refundId=uuid(o.refundId);
 if(o.action==="register-destination"){
  if(keys!=="accountHolder,accountNumber,action,bank,orderId,refundId")throw invalid();
  const {bank,accountHolder,accountNumber}=parseDestination(o);
  return {action:"register-destination" as const,orderId,refundId,bank,accountHolder,accountNumber};
 }
 if(o.action==="payout-details"||o.action==="attest"||o.action==="begin-payout"){
  if(keys!=="action,orderId,refundId")throw invalid();
  return {action:o.action,orderId,refundId} as {action:"payout-details"|"attest"|"begin-payout";orderId:string;refundId:string};
 }
 if(o.action==="reveal-destination"){
  if(keys!=="action,orderId,refundId")throw invalid();
  return {action:"reveal-destination" as const,orderId,refundId};
 }
 if(o.action==="claim"||o.action==="withdraw"){
  if(keys!=="action,orderId,refundId")throw invalid();
  return {action:o.action,orderId,refundId} as {action:"claim"|"withdraw";orderId:string;refundId:string};
 }
 if(o.action!=="verify"||keys!=="action,amountWon,orderId,refundId,sentAt,transactionReference"||typeof o.amountWon!=="number"||!Number.isSafeInteger(o.amountWon)||o.amountWon<=0||typeof o.transactionReference!=="string"||typeof o.sentAt!=="string")throw invalid();
 return {action:"verify" as const,orderId,refundId,amountWon:o.amountWon,transactionReference:o.transactionReference,sentAt:o.sentAt};
}
type RefundView={id:string;status:string;amountWon:string;originalAmountWon:string;feeWon:string;createdAt:Date;seatLabels:string[];claimedAt:Date|null;completedAt:Date|null;customerCanceled:boolean;seatsReleased:boolean;hasDestination:boolean};
export async function readManualRefundView(tx:SqlExecutor,orderId:string){
 const [order]=await tx<{status:string;paymentId:string|null}>(`SELECT status,confirmed_payment_id AS "paymentId" FROM orders WHERE id=$1::uuid AND payment_mode='MANUAL_TRANSFER'`,[orderId]);
 if(!order)throw new AppError("NOT_FOUND","계좌이체 주문을 찾을 수 없습니다.");
 const seats=await tx<{id:string;label:string;price:string}>(`SELECT i.id,s.seat_label AS label,i.price::text FROM order_items i JOIN session_seats ss ON ss.id=i.session_seat_id JOIN seats s ON s.id=ss.seat_id JOIN tickets t ON t.order_item_id=i.id
 WHERE i.order_id=$1::uuid AND t.status='ISSUED' AND ss.status='SOLD' AND ss.sold_order_item_id=i.id
 AND NOT EXISTS(SELECT 1 FROM refund_items ri JOIN refunds r ON r.id=ri.refund_id WHERE ri.order_item_id=i.id AND r.status IN ('REQUESTED','VERIFYING','COMPLETED'))
 ORDER BY s.seat_label,i.id`,[orderId]);
 const refunds=await tx<RefundView>(`SELECT r.id,r.status,r.total_amount::text AS "amountWon",
 (SELECT sum(i.price)::text FROM refund_items ri JOIN order_items i ON i.id=ri.order_item_id AND i.order_id=ri.order_id WHERE ri.refund_id=r.id) AS "originalAmountWon",
 (SELECT (sum(i.price)-r.total_amount)::text FROM refund_items ri JOIN order_items i ON i.id=ri.order_item_id AND i.order_id=ri.order_id WHERE ri.refund_id=r.id) AS "feeWon",
 r.created_at AS "createdAt",r.completed_at AS "completedAt",(r.customer_seats_released_at IS NOT NULL AND r.requested_by_admin_id IS NULL) AS "customerCanceled",r.customer_seats_released_at IS NOT NULL AS "seatsReleased",r.refund_destination_encrypted IS NOT NULL AS "hasDestination",
 ARRAY(SELECT s.seat_label FROM refund_items ri JOIN order_items i ON i.id=ri.order_item_id JOIN session_seats ss ON ss.id=i.session_seat_id JOIN seats s ON s.id=ss.seat_id WHERE ri.refund_id=r.id ORDER BY s.seat_label,i.id) AS "seatLabels",
 (SELECT min(created_at) FROM admin_audit_logs WHERE target_type='REFUND' AND target_id=r.id AND action='MANUAL_REFUND_CLAIMED') AS "claimedAt"
 FROM refunds r WHERE r.order_id=$1::uuid AND r.provider='MANUAL_TRANSFER' AND r.refund_type='SEAT'
 ORDER BY (r.status NOT IN ('REQUESTED','VERIFYING')),r.created_at DESC,r.id LIMIT 51`,[orderId]);
 return {orderStatus:order.status,seats:order.status==="PAID"&&order.paymentId?seats:[],refunds:refunds.slice(0,50),hasMore:refunds.length>50};
}
export async function handleManualRefund(request:Request,deps:TransferAdminDeps):Promise<Response>{
 try{
 if(!deps.enabled()||!deps.allowPasswordOnly)return unavailable();
 const session=token(request);if(!isValidToken(session))return unauthorized();
 if(request.method==="GET"){
  const qs=new URL(request.url).searchParams;if([...qs.keys()].some(k=>k!=="orderId")||qs.getAll("orderId").length!==1)throw invalid();
  const orderId=uuid(qs.get("orderId"));
  const data=await deps.tx(async tx=>await requireAdminInTx(tx,session,"BANK_RECEIPT_READ",deps.allowPasswordOnly,true)?readManualRefundView(tx,orderId):null);
  return data===null?unauthorized():response(data,200);
 }
 csrf(request,deps);
 if(request.method!=="POST"||(request.headers.get("content-type")??"").split(";")[0].trim().toLowerCase()!=="application/json")throw invalid();
 let raw:unknown;try{raw=JSON.parse(await limitedText(request));}catch{throw invalid();}
 const input=parseManualRefundAction(raw);
 const data=await deps.tx(async tx=>{
 const admin=await requireAdminInTx(tx,session,"BANK_RECEIPT_READ",deps.allowPasswordOnly,true);if(!admin)return null;
 if(input.action==="register-destination"||input.action==="payout-details"){
  const actor=await requireAdminInTx(tx,session,"REFUND_RECORD",deps.allowPasswordOnly,true);if(!actor||actor.id!==admin.id)return null;
  if(input.action==="register-destination"){
   if(!await lockOrderForPayment(tx,input.orderId))throw invalid();
   const [saved]=await tx(`UPDATE refunds SET refund_destination_encrypted=$3,updated_at=clock_timestamp() WHERE id=$1::uuid AND order_id=$2::uuid AND provider='MANUAL_TRANSFER' AND refund_type='SEAT' AND status='REQUESTED' AND customer_seats_released_at IS NOT NULL AND requested_by_admin_id IS NOT NULL AND refund_destination_encrypted IS NULL RETURNING id`,[input.refundId,input.orderId,encryptPii(deps.piiKeys(),"refunds.destination",JSON.stringify({refundId:input.refundId,bank:input.bank,accountNumber:input.accountNumber,accountHolder:input.accountHolder}))]);
   if(!saved)throw new AppError("INVALID_STATE_TRANSITION","환불 계좌를 등록할 수 없습니다. 최신 상태를 확인해 주세요.");
   await tx(`INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,after_data) VALUES($1::uuid,'MANUAL_REFUND_DESTINATION_REGISTERED','REFUND',$2::uuid,'{}'::jsonb) RETURNING id`,[admin.id,input.refundId]);
   return {registered:true};
  }
  const [row]=await tx<{stored:string}>(`SELECT refund_destination_encrypted AS stored FROM refunds WHERE id=$1::uuid AND order_id=$2::uuid AND provider='MANUAL_TRANSFER' AND refund_type='SEAT' AND status IN ('REQUESTED','VERIFYING') AND customer_seats_released_at IS NOT NULL AND refund_destination_encrypted IS NOT NULL FOR SHARE`,[input.refundId,input.orderId]);
  if(!row)throw new AppError("NOT_FOUND","등록된 환불 계좌가 없습니다.");
  const data=JSON.parse(decryptPii(deps.piiKeys(),"refunds.destination",row.stored));if(data.refundId!==input.refundId)throw invalid();
  await tx(`INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,after_data) VALUES($1::uuid,'PII_REVEAL','REFUND',$2::uuid,jsonb_build_object('field','refundDestination')) RETURNING id`,[admin.id,input.refundId]);
  return {bank:data.bank,accountNumber:data.accountNumber,accountHolder:data.accountHolder};
 }
 if(input.action==="reveal-destination"){
  const payout=await requireAdminInTx(tx,session,"REFUND_RECORD",deps.allowPasswordOnly,true);
  const reveal=await requireAdminInTx(tx,session,"PII_REVEAL",false,true);
  if(!payout||!reveal||payout.id!==admin.id||reveal.id!==admin.id)return null;
  const [row]=await tx<{stored:string}>(`SELECT refund_destination_encrypted AS stored FROM refunds
    WHERE id=$1::uuid AND order_id=$2::uuid AND provider='MANUAL_TRANSFER' AND status='VERIFYING'
      AND customer_seats_released_at IS NOT NULL AND refund_destination_encrypted IS NOT NULL FOR SHARE`,[input.refundId,input.orderId]);
  if(!row)throw new AppError("NOT_FOUND","열람할 환불 계좌가 없습니다.");
  const data=JSON.parse(decryptPii(deps.piiKeys(),"refunds.destination",row.stored));
  if(data.refundId!==input.refundId)throw new Error("Refund destination binding mismatch");
  await tx(`INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,after_data)
    VALUES ($1::uuid,'PII_REVEAL','REFUND',$2::uuid,jsonb_build_object('field','refundDestination')) RETURNING id`,[admin.id,input.refundId]);
  return {bank:data.bank,accountNumber:data.accountNumber,accountHolder:data.accountHolder};
 }
 const capability=(input.action==="prepare"||input.action==="cancel")?"REFUND_REQUEST":(input.action==="claim"||input.action==="begin-payout")?"REFUND_APPROVE":input.action==="withdraw"?"REFUND_WITHDRAW":"REFUND_VERIFY";
 const actor=await requireAdminInTx(tx,session,capability,deps.allowPasswordOnly,true);if(!actor||actor.id!==admin.id)return null;
 if(input.action==="claim"||input.action==="begin-payout"||input.action==="verify"||input.action==="attest"){
 const recorder=await requireAdminInTx(tx,session,"REFUND_RECORD",deps.allowPasswordOnly,true);if(!recorder||recorder.id!==admin.id)return null;
 }
 if(input.action==="cancel"){
  const approver=await requireAdminInTx(tx,session,"REFUND_APPROVE",deps.allowPasswordOnly,true);if(!approver||approver.id!==admin.id)return null;
  const key=parseIdempotencyKey(request.headers.get("idempotency-key"));
  const {destination,...cancel}=input;
  const fingerprint=destination?{...cancel,destinationProof:signVersioned(deps.piiKeys(),"admin-refund-destination-idempotency",JSON.stringify(destination))}:cancel;
  const idem=await acquireIdempotency(tx,{scope:"admin.manual-cancel."+input.orderId,ownerKeyHash:sha256Hex("nazir:admin-idempotency:"+admin.id),keyHash:idempotencyKeyHash(key),requestHash:requestHash(fingerprint)});
  if(idem.kind==="replay")return idem.responseBody;
  const result=await cancelAdminBooking(tx,input.orderId,input.itemIds,admin.id,input.reason,destination?{destination,piiKeys:deps.piiKeys()}:undefined);
  await completeIdempotency(tx,idem.recordId,{resourceType:"ORDER",resourceId:input.orderId,responseStatus:200,responseBody:result});return result;
 }
 if(input.action==="prepare"){
 const key=parseIdempotencyKey(request.headers.get("idempotency-key"));
 const idem=await acquireIdempotency(tx,{scope:"admin.manual-refund."+input.orderId,ownerKeyHash:sha256Hex("nazir:admin-idempotency:"+admin.id),keyHash:idempotencyKeyHash(key),requestHash:requestHash(input)});
 if(idem.kind==="replay")return idem.responseBody;
 const order=await lockOrderForPayment(tx,input.orderId);if(!order)throw new AppError("NOT_FOUND","주문을 찾을 수 없습니다.");
 await lockOrderPayments(tx,input.orderId);
 const [o]=await tx<{paymentId:string|null}>(`SELECT confirmed_payment_id AS "paymentId" FROM orders WHERE id=$1::uuid AND payment_mode='MANUAL_TRANSFER'`,[input.orderId]);
 if(!o?.paymentId)throw new AppError("INVALID_STATE_TRANSITION","확정된 입금이 없습니다.");
 const rows=await tx<{id:string;price:string}>(`SELECT id,price::text FROM order_items WHERE order_id=$1::uuid AND id=ANY($2::uuid[])`,[input.orderId,input.itemIds]);
 if(rows.length!==input.itemIds.length)throw invalid();
 const refund=await prepareManualTestRefund(tx,input.orderId,admin.id,{paymentId:o.paymentId,refundType:"SEAT",items:rows.map(i=>({orderItemId:i.id,amount:Number(i.price)})),reason:"고객 요청 · 테스트 전액 환불"},input.intake);
 await completeIdempotency(tx,idem.recordId,{resourceType:"ORDER",resourceId:input.orderId,responseStatus:200,responseBody:refund});
 return refund;
 }
 const [bound]=await tx<{id:string}>(`SELECT r.id FROM refunds r JOIN orders o ON o.id=r.order_id WHERE r.id=$1::uuid AND r.order_id=$2::uuid AND r.provider='MANUAL_TRANSFER' AND o.payment_mode='MANUAL_TRANSFER'`,[input.refundId,input.orderId]);
 if(!bound)throw new AppError("NOT_FOUND","이 주문의 환불을 찾을 수 없습니다.");
 if(input.action==="claim"||input.action==="begin-payout")return claimManualTestRefund(tx,input.refundId,admin.id,input.action==="begin-payout");
 if(input.action==="withdraw")return withdrawRefund(tx,input.refundId,admin.id,"송금 처리 시작 전 요청 철회");
 if(input.action==="attest")return attestManualRefund(tx,input.refundId,admin.id);
 if(input.action==="verify")return verifyManualTestRefund(tx,input.refundId,admin.id,deps.accountAlias(),input);
 throw invalid();
 });
 return data===null?unauthorized():response(data,200);
 }catch(e){if(e instanceof RefundLimitError)return response({error:{code:"REFUND_NOT_ELIGIBLE",message:"환불 가능 조건을 충족하지 않습니다.",details:{reason:e.reason}}},422);return failure(e);}
}
