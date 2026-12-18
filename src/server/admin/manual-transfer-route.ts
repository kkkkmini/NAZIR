import {AppError} from "../lib/errors";
import {isValidToken} from "../lib/cookies";
import {decryptPii,type PiiField} from "../lib/crypto/pii";
import type {Keyring} from "../lib/secrets";
import {UUID} from "../payments/tx-common";
import {recordBankReceiptInTx,approveBankReceiptInTx,confirmBankReceiptInTx,attestManualReceiptInTx} from "../booking/manual-transfer-settlement";
import {claimExceptionReturn,verifyExceptionReturn} from "./manual-transfer-exception-return";
import {expireManualTransferInTx,cancelUnpaidManualTestInTx,rejectUnfundedReportInTx} from "../booking/order-lifecycle";
import {listTransferIntakes,recordTransferIntake,parseTransferIntake} from "./manual-transfer-intake";
import {setManualTestSales} from "./manual-transfer-sales";
import {readManualHealth} from "./manual-transfer-health";
import {readManualCashReport,readManualMirrorStatus,manualCashCsv} from "./manual-transfer-cash";
import {WORKLIST_JOINS,WORKLIST_FILTERS,readManualWorkCounts} from "./manual-transfer-worklist";
import {listTransferReceiptReviews} from "./manual-transfer-review-read";
import {parseAmountReview,readAmountReview,saveAmountReview} from "../booking/manual-receipt-amount-review";
import {requireAdminInTx} from "./session-store";
import {csrf,failure,limitedText,response,token,unauthorized,unavailable,type AdminRouteDeps} from "./auth-route";
export interface TransferAdminDeps extends AdminRouteDeps{
 enabled:()=>boolean;accountAlias:()=>string;piiKeys:()=>Keyring;
}
const invalid=()=>new AppError("VALIDATION_FAILED","입금 기록을 확인해 주세요.");
export type TransferAdminAction="record"|"approve"|"confirm";
export function parseTransferAdminBody(body:unknown,action:TransferAdminAction){
 if(!body||typeof body!=="object"||Array.isArray(body))throw invalid();
 const o=body as Record<string,unknown>;
 if(action==="record"||action==="confirm"){
 if(Object.keys(o).sort().join(",")!==(action==="confirm"?(o.recordOnly===true?"amountWon,orderId,receivedAt,recordOnly,transactionReference":"amountWon,orderId,receivedAt,transactionReference"):"amountWon,receivedAt,transactionReference")||typeof o.amountWon!=="number"||!Number.isSafeInteger(o.amountWon)||o.amountWon<=0||typeof o.receivedAt!=="string"||typeof o.transactionReference!=="string")throw invalid();
 const evidence={amountWon:o.amountWon,receivedAt:o.receivedAt,transactionReference:o.transactionReference};
 if(action==="confirm"){if(typeof o.orderId!=="string"||!UUID.test(o.orderId))throw invalid();return {kind:"confirm" as const,orderId:o.orderId,...evidence,...(o.recordOnly===true?{recordOnly:true as const}:{})};}
 return {kind:"record" as const,...evidence};
 }
 if(Object.keys(o).sort().join(",")!=="orderId,receiptId"||typeof o.orderId!=="string"||!UUID.test(o.orderId)||typeof o.receiptId!=="string"||!UUID.test(o.receiptId))throw invalid();
 return {kind:"approve" as const,orderId:o.orderId,receiptId:o.receiptId};
}
export async function handleTransferAdminWrite(request:Request,deps:TransferAdminDeps,action:TransferAdminAction):Promise<Response>{
 try{
 if(!deps.enabled()||!deps.allowPasswordOnly)return unavailable();
 csrf(request,deps);const session=token(request);if(!isValidToken(session))return unauthorized();
 if((request.headers.get("content-type")??"").split(";")[0].trim().toLowerCase()!=="application/json")throw invalid();
 let raw:unknown;try{raw=JSON.parse(await limitedText(request));}catch{throw invalid();}
 const body=parseTransferAdminBody(raw,action),alias=deps.accountAlias();
 if(!/^[A-Za-z0-9_-]{1,40}$/.test(alias))return unavailable();
 const data=await deps.tx(async tx=>{
 const admin=await requireAdminInTx(tx,session,action==="record"?"BANK_RECEIPT_RECORD":"BANK_RECEIPT_APPROVE",deps.allowPasswordOnly,true);
 if(!admin)return null;
 if(body.kind==="confirm"){
 const recorder=await requireAdminInTx(tx,session,"BANK_RECEIPT_RECORD",deps.allowPasswordOnly,true);if(!recorder||recorder.id!==admin.id)return null;
 return confirmBankReceiptInTx(tx,admin.id,body.orderId,{accountAlias:alias,amountWon:body.amountWon,receivedAt:body.receivedAt,transactionReference:body.transactionReference},body.recordOnly===true);
 }
 return body.kind==="record"?recordBankReceiptInTx(tx,admin.id,{accountAlias:alias,amountWon:body.amountWon,receivedAt:body.receivedAt,transactionReference:body.transactionReference}):approveBankReceiptInTx(tx,admin.id,body.orderId,body.receiptId,alias);
 });
 return data===null?unauthorized():response(data,200);
 }catch(e){return failure(e);}
}
type QueueRow={id:string;status:string;order_number:string;total_amount:string;deposit_due_at:Date;hold_expires_at:Date;deposit_reported_at:Date|null;server_now:Date;customer_name:string|null;customer_phone:string|null;deposit_sender_name:string|null;seat_count:number;seat_labels:string[];show_session_id:string;starts_at:Date;phase:string;review_count:number;unresolved_count:number;refund_count:number;refund_requested:number;refund_verifying:number;refund_amount:string;request_count:number;completed_at:Date|null};
export async function handleTransferAdminQueue(request:Request,deps:TransferAdminDeps):Promise<Response>{
 try{
 if(!deps.enabled()||!deps.allowPasswordOnly)return unavailable();
 const session=token(request);if(!isValidToken(session))return unauthorized();
 const qs=new URL(request.url).searchParams;const limit=qs.get("limit")??"50",offset=qs.get("offset")??"0",orderId=qs.get("orderId"),view=qs.get("view")??"pending";
 if(orderId!==null&&(!UUID.test(orderId)||qs.getAll("orderId").length!==1||qs.has("limit")||qs.has("offset")||qs.has("view")))throw invalid();
 if([...qs.keys()].some(k=>k!=="limit"&&k!=="offset"&&k!=="orderId"&&k!=="view")||qs.getAll("view").length>1||!Object.keys(WORKLIST_FILTERS).includes(view)||qs.getAll("limit").length>1||qs.getAll("offset").length>1||!/^\d{1,3}$/.test(limit)||!/^\d{1,5}$/.test(offset)||Number(limit)<1||Number(limit)>100)throw invalid();
 const result=await deps.tx(async tx=>{
 const admin=await requireAdminInTx(tx,session,"BANK_RECEIPT_READ",deps.allowPasswordOnly,true);if(!admin)return null;
 const rows=await tx<QueueRow>(`SELECT o.id,o.status,o.order_number,o.total_amount::text,o.deposit_due_at,o.hold_expires_at,o.deposit_reported_at,statement_timestamp() AS server_now,o.customer_name,o.customer_phone,o.deposit_sender_name,o.show_session_id,s.starts_at,
 (SELECT count(*)::int FROM order_items i WHERE i.order_id=o.id) AS seat_count, ARRAY(SELECT st.seat_label FROM order_items i JOIN session_seats ss ON ss.id=i.session_seat_id JOIN seats st ON st.id=ss.seat_id WHERE i.order_id=o.id ORDER BY st.seat_label LIMIT 10) AS seat_labels, reviews.n+CASE WHEN amount_review.id IS NULL THEN 0 ELSE 1 END AS review_count,reviews.unresolved+CASE WHEN (amount_review.id IS NOT NULL AND (o.status='PENDING' OR amount_review.pending>0 OR amount_review.amount-amount_review.returned>CASE WHEN o.paid_at IS NOT NULL THEN o.total_amount ELSE 0 END)) THEN 1 ELSE 0 END AS unresolved_count,refunds.n AS refund_count,refunds.requested AS refund_requested,refunds.verifying AS refund_verifying,refunds.amount AS refund_amount, ARRAY(SELECT st.seat_label FROM refunds rr JOIN refund_items ri ON ri.refund_id=rr.id JOIN order_items i ON i.id=ri.order_item_id JOIN session_seats ss ON ss.id=i.session_seat_id JOIN seats st ON st.id=ss.seat_id WHERE rr.order_id=o.id AND rr.provider='MANUAL_TRANSFER' AND rr.status IN ('REQUESTED','VERIFYING') ORDER BY st.seat_label) AS refund_seat_labels,requests.n AS request_count,completed.at AS completed_at,
 CASE WHEN o.status<>'PENDING' THEN 'CLOSED' WHEN o.deposit_reported_at IS NOT NULL THEN 'REPORTED' WHEN statement_timestamp()<o.deposit_due_at THEN 'DEPOSIT_OPEN' WHEN statement_timestamp()<o.hold_expires_at THEN 'REPORT_ONLY' ELSE 'RELEASE_DUE' END AS phase
 FROM orders o JOIN show_sessions s ON s.id=o.show_session_id
 ${WORKLIST_JOINS}
 WHERE o.payment_mode='MANUAL_TRANSFER' AND (($3::uuid IS NULL AND (${Object.entries(WORKLIST_FILTERS).map(([k,v])=>`($4::text='${k}' AND ${v})`).join(" OR ")})) OR o.id=$3::uuid)
 ORDER BY (CASE WHEN $4::text='completed' THEN completed.at END) DESC NULLS LAST,(CASE WHEN $4::text='exceptions' THEN reviews.unresolved=0 ELSE false END),(o.deposit_reported_at IS NULL),o.deposit_reported_at NULLS LAST,o.hold_expires_at,o.id LIMIT $1::int OFFSET $2::int`,[Number(limit)+1,Number(offset),orderId,view]);
 const keys=deps.piiKeys();
 const clear=(field:PiiField,value:string|null)=>{if(value===null)return null;try{return decryptPii(keys,field,value);}catch{return null;}};
 const items=rows.slice(0,Number(limit)).map(({customer_name,customer_phone,deposit_sender_name,...r})=>({...r,customerName:clear("orders.customer_name",customer_name),customerPhone:clear("orders.customer_phone",customer_phone),depositSenderName:clear("orders.deposit_sender_name",deposit_sender_name),contactVerified:false}));
 const receiptReviews=orderId!==null&&items.length===1?await listTransferReceiptReviews(tx,orderId):undefined;
 const requestIntakes=orderId!==null&&items.length===1?await listTransferIntakes(tx,orderId):undefined;
 const amountReview=orderId!==null&&items.length===1?await readAmountReview(tx,orderId):null;
 return {items,limit:Number(limit),offset:Number(offset),hasMore:rows.length>Number(limit),...(receiptReviews?{receiptReviews}:{}),...(requestIntakes?{requestIntakes,amountReview}:{})};
 });
 return result===null?unauthorized():response(result,200);
 }catch(e){return failure(e);}
}

/** Test-only support intake. The same strict runtime gate, CSRF and authenticated financial operator as receipt recording. */
export async function handleTransferIntake(request:Request,deps:TransferAdminDeps):Promise<Response>{
 try{
 if(!deps.enabled()||!deps.allowPasswordOnly)return unavailable();
 csrf(request,deps);const session=token(request);if(!isValidToken(session))return unauthorized();
 if((request.headers.get("content-type")??"").split(";")[0].trim().toLowerCase()!=="application/json")throw invalid();
 let raw:unknown;try{raw=JSON.parse(await limitedText(request));}catch{throw invalid();}
 const input=parseTransferIntake(raw);
 const data=await deps.tx(async tx=>{
 const admin=await requireAdminInTx(tx,session,"BANK_RECEIPT_READ",deps.allowPasswordOnly,true);
 if(!admin)return null;
 const operator=await requireAdminInTx(tx,session,"REFUND_REQUEST",deps.allowPasswordOnly,true);
 if(!operator||operator.id!==admin.id)return null;
 return recordTransferIntake(tx,admin.id,input);
 });
 return data===null?unauthorized():response(data,200);
 }catch(e){return failure(e);}
}

/** Operator fallback; cannot shorten the protection window or release reported holds. */
export async function handleTransferExpiry(request:Request,deps:TransferAdminDeps):Promise<Response>{
 try{
 if(!deps.enabled()||!deps.allowPasswordOnly)return unavailable();
 csrf(request,deps);const session=token(request);if(!isValidToken(session))return unauthorized();
 if((request.headers.get("content-type")??"").split(";")[0].trim().toLowerCase()!=="application/json")throw invalid();
 let raw:unknown;try{raw=JSON.parse(await limitedText(request));}catch{throw invalid();}
 if(!raw||typeof raw!=="object"||Array.isArray(raw)||Object.keys(raw).join(",")!=="orderId")throw invalid();
 const {orderId}=raw as Record<string,unknown>;if(typeof orderId!=="string"||!UUID.test(orderId))throw invalid();
 const result=await deps.tx(async tx=>{
 const admin=await requireAdminInTx(tx,session,"BANK_RECEIPT_APPROVE",deps.allowPasswordOnly,true);
 return admin?expireManualTransferInTx(tx,orderId,admin.id):null;
 });
 return result===null?unauthorized():response(result,200);
 }catch(e){return failure(e);}
}

/** Isolated rehearsal of return of an unallocated bank receipt. Not a ticket refund. */
export async function handleExceptionReturn(request:Request,deps:TransferAdminDeps):Promise<Response>{
 try{
 if(!deps.enabled()||!deps.allowPasswordOnly)return unavailable();
 csrf(request,deps);const session=token(request);if(!isValidToken(session))return unauthorized();
 if((request.headers.get("content-type")??"").split(";")[0].trim().toLowerCase()!=="application/json")throw invalid();
 let raw:unknown;try{raw=JSON.parse(await limitedText(request));}catch{throw invalid();}
 if(!raw||typeof raw!=="object"||Array.isArray(raw))throw invalid();
 const o=raw as Record<string,unknown>,keys=Object.keys(o).sort().join(",");
 const {orderId,receiptId,action}=o;if(typeof orderId!=="string"||!UUID.test(orderId)||typeof receiptId!=="string"||!UUID.test(receiptId))throw invalid();
 if(action!=="claim"&&action!=="verify")throw invalid();
 if(action==="claim"&&keys!=="action,orderId,receiptId")throw invalid();
 const {amountWon,sentAt,transactionReference}=o;
 if(action==="verify"&&(keys!=="action,amountWon,orderId,receiptId,sentAt,transactionReference"||typeof amountWon!=="number"||!Number.isSafeInteger(amountWon)||amountWon<=0||typeof sentAt!=="string"||typeof transactionReference!=="string"))throw invalid();
 const data=await deps.tx(async tx=>{
 const admin=await requireAdminInTx(tx,session,"BANK_RECEIPT_APPROVE",deps.allowPasswordOnly,true);if(!admin)return null;
 const recorder=await requireAdminInTx(tx,session,"REFUND_RECORD",deps.allowPasswordOnly,true);if(!recorder||recorder.id!==admin.id)return null;
 const verifier=await requireAdminInTx(tx,session,action==="claim"?"REFUND_APPROVE":"REFUND_VERIFY",deps.allowPasswordOnly,true);if(!verifier||verifier.id!==admin.id)return null;
 return action==="claim"?claimExceptionReturn(tx,admin.id,orderId,receiptId,deps.accountAlias()):verifyExceptionReturn(tx,admin.id,orderId,receiptId,deps.accountAlias(),{amountWon:amountWon as number,sentAt:sentAt as string,transactionReference:transactionReference as string});
 });
 return data===null?unauthorized():response(data,200);
 }catch(e){return failure(e);}
}

/** Test-only cancellation of an unreported order after recorded customer request and bank check. */
export async function handleTransferCancel(request:Request,deps:TransferAdminDeps):Promise<Response>{
 try{
 if(!deps.enabled()||!deps.allowPasswordOnly)return unavailable();
 csrf(request,deps);const session=token(request);if(!isValidToken(session))return unauthorized();
 if((request.headers.get("content-type")??"").split(";")[0].trim().toLowerCase()!=="application/json")throw invalid();
 let raw:unknown;try{raw=JSON.parse(await limitedText(request));}catch{throw invalid();}
 if(!raw||typeof raw!=="object"||Array.isArray(raw)||Object.keys(raw).sort().join(",")!=="bankChecked,intakeId,orderId")throw invalid();
 const {orderId,intakeId,bankChecked}=raw as Record<string,unknown>;
 if(typeof orderId!=="string"||!UUID.test(orderId)||typeof intakeId!=="string"||!UUID.test(intakeId)||bankChecked!==true)throw invalid();
 const data=await deps.tx(async tx=>{
 const admin=await requireAdminInTx(tx,session,"BANK_RECEIPT_APPROVE",deps.allowPasswordOnly,true);if(!admin)return null;
 const actor=await requireAdminInTx(tx,session,"REFUND_REQUEST",deps.allowPasswordOnly,true);if(!actor||actor.id!==admin.id)return null;
 return cancelUnpaidManualTestInTx(tx,orderId,admin.id,intakeId);
 });
 return data===null?unauthorized():response(data,200);
 }catch(e){return failure(e);}
}

/** Explicit operator bank recheck, never automatic. Only isolated rehearsal. */
export async function handleRejectUnfundedReport(request:Request,deps:TransferAdminDeps,exception=false):Promise<Response>{
 try{
 if(!deps.enabled()||!deps.allowPasswordOnly)return unavailable();
 csrf(request,deps);const session=token(request);if(!isValidToken(session))return unauthorized();
 if((request.headers.get("content-type")??"").split(";")[0].trim().toLowerCase()!=="application/json")throw invalid();
 let raw:unknown;try{raw=JSON.parse(await limitedText(request));}catch{throw invalid();}
 if(!raw||typeof raw!=="object"||Array.isArray(raw)||Object.keys(raw).sort().join(",")!=="bankChecked,orderId")throw invalid();
 const {orderId,bankChecked}=raw as Record<string,unknown>;
 if(typeof orderId!=="string"||!UUID.test(orderId)||bankChecked!==true)throw invalid();
 const data=await deps.tx(async tx=>{
 const admin=await requireAdminInTx(tx,session,"BANK_RECEIPT_APPROVE",deps.allowPasswordOnly,true);if(!admin)return null;
 return rejectUnfundedReportInTx(tx,orderId,admin.id,exception?deps.accountAlias():undefined);
 });
 return data===null?unauthorized():response(data,200);
 }catch(e){return failure(e);}
}

export async function handleManualWorkCounts(request:Request,deps:TransferAdminDeps):Promise<Response>{
 try{
 if(!deps.enabled()||!deps.allowPasswordOnly)return unavailable();
 const session=token(request);if(!isValidToken(session))return unauthorized();
 const data=await deps.tx(async tx=>await requireAdminInTx(tx,session,"BANK_RECEIPT_READ",deps.allowPasswordOnly,true)?readManualWorkCounts(tx):null);
 return data===null?unauthorized():response(data,200);
 }catch(e){return failure(e);}
}

export async function handleManualSales(request:Request,deps:TransferAdminDeps):Promise<Response>{
 try{
 if(!deps.enabled()||!deps.allowPasswordOnly)return unavailable();
 const session=token(request);if(!isValidToken(session))return unauthorized();
 if(request.method==="GET"){
 const data=await deps.tx(async tx=>await requireAdminInTx(tx,session,"SALES_CONTROL",deps.allowPasswordOnly,true)?tx(`SELECT ss.id,ss.sales_status AS "salesStatus" FROM show_sessions ss JOIN shows sh ON sh.id=ss.show_id WHERE sh.status='PUBLISHED' ORDER BY ss.starts_at,ss.id`,[]):null);
 return data===null?unauthorized():response({items:data},200);
 }
 csrf(request,deps);
 if(request.method!=="POST"||(request.headers.get("content-type")??"").split(";")[0].trim().toLowerCase()!=="application/json")throw invalid();
 let raw:unknown;try{raw=JSON.parse(await limitedText(request));}catch{throw invalid();}
 if(!raw||typeof raw!=="object"||Array.isArray(raw)||Object.keys(raw).sort().join(",")!=="salesStatus,sessionId")throw invalid();
 const {sessionId,salesStatus}=raw as Record<string,unknown>;
 if(typeof sessionId!=="string"||!UUID.test(sessionId)||(salesStatus!=="PAUSED"&&salesStatus!=="ON_SALE"))throw invalid();
 const data=await deps.tx(async tx=>{
 const admin=await requireAdminInTx(tx,session,"SALES_CONTROL",deps.allowPasswordOnly,true);
 return admin?setManualTestSales(tx,admin.id,sessionId,salesStatus):null;
 });
 return data===null?unauthorized():response(data,200);
 }catch(e){return failure(e);}
}

/** Read-only cash reconciliation. CSV is a detached snapshot, never a live bank balance. */
export async function handleManualCash(request:Request,deps:TransferAdminDeps):Promise<Response>{
 try{
 if(!deps.enabled()||!deps.allowPasswordOnly)return unavailable();
 const session=token(request);if(!isValidToken(session))return unauthorized();
 const qs=new URL(request.url).searchParams,format=qs.get("format"),offset=qs.get("offset")??"0";
 if([...qs.keys()].some(k=>!["format","offset"].includes(k)||qs.getAll(k).length!==1)||format!==null&&format!=="csv"||!/^\d{1,5}$/.test(offset)||Number(offset)>10000||(format==="csv"&&qs.has("offset")))throw invalid();
 const data=await deps.tx(async tx=>{
 const admin=await requireAdminInTx(tx,session,"BANK_RECEIPT_READ",deps.allowPasswordOnly,true);if(!admin)return null;
 const report=await readManualCashReport(tx,deps.accountAlias(),format==="csv"?5000:50,Number(offset));
 if(format==="csv"&&report.hasMore)throw new AppError("INVALID_STATE_TRANSITION","내보내기 범위가 너무 큽니다. 개발팀에 문의하세요.");
 return {...report,mirror:await readManualMirrorStatus(tx)};
 });
 if(data===null)return unauthorized();
 if(format==="csv")return new Response(manualCashCsv(data.items),{headers:{"Content-Type":"text/csv; charset=utf-8","Content-Disposition":"attachment; filename=NAZIR-test-cash.csv","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
 return response(data,200);
 }catch(e){return failure(e);}
}

export async function handleManualHealth(request:Request,deps:TransferAdminDeps):Promise<Response>{
 try{
 if(!deps.enabled()||!deps.allowPasswordOnly)return unavailable();
 const session=token(request);if(!isValidToken(session))return unauthorized();
 const data=await deps.tx(async tx=>await requireAdminInTx(tx,session,"BANK_RECEIPT_READ",deps.allowPasswordOnly,true)?readManualHealth(tx):null);
 return data===null?unauthorized():response(data,200);
 }catch(e){return failure(e);}
}

/** Bounded, explicitly initiated operator fallback. Never a scheduled invocation.
 * Authorize each isolated transaction; a failed order cannot roll back the others. */
export async function handleManualExpiryBatch(request:Request,deps:TransferAdminDeps):Promise<Response>{
 try{
 if(!deps.enabled()||!deps.allowPasswordOnly)return unavailable();
 if(request.method!=="POST")throw invalid();
 csrf(request,deps);const session=token(request);if(!isValidToken(session))return unauthorized();
 if((request.headers.get("content-type")??"").split(";")[0].trim().toLowerCase()!=="application/json")throw invalid();
 let raw:unknown;try{raw=JSON.parse(await limitedText(request));}catch{throw invalid();}
 if(!raw||typeof raw!=="object"||Array.isArray(raw)||Object.keys(raw).length!==1||(raw as Record<string,unknown>).confirm!==true)throw invalid();
 const ids=await deps.tx(async tx=>{
 const admin=await requireAdminInTx(tx,session,"BANK_RECEIPT_APPROVE",deps.allowPasswordOnly,true);if(!admin)return null;
 return tx<{id:string}>(`SELECT id FROM orders WHERE payment_mode='MANUAL_TRANSFER' AND status='PENDING' AND deposit_reported_at IS NULL AND hold_expires_at<=clock_timestamp() ORDER BY hold_expires_at,id LIMIT 20`,[]);
 });
 if(ids===null)return unauthorized();
 const summary={scanned:ids.length,expired:0,releasedSeats:0,skipped:0,failed:0,authorizationEnded:false};
 for(const {id} of ids){
  try{
   const outcome=await deps.tx(async tx=>{
    const admin=await requireAdminInTx(tx,session,"BANK_RECEIPT_APPROVE",deps.allowPasswordOnly,true);
    return admin?expireManualTransferInTx(tx,id,admin.id):null;
   });
   if(outcome===null){summary.authorizationEnded=true;break;}
   if(outcome.kind==="expired"){summary.expired++;summary.releasedSeats+=outcome.seats;}else summary.skipped++;
  }catch{summary.failed++;}
 }
 return response(summary,200);
 }catch(e){return failure(e);}
}

export async function handleManualAttest(request:Request,deps:TransferAdminDeps):Promise<Response>{
 try{
 if(!deps.enabled()||!deps.allowPasswordOnly)return unavailable();
 if(request.method!=="POST")throw invalid();
 csrf(request,deps);const session=token(request);if(!isValidToken(session))return unauthorized();
 if((request.headers.get("content-type")??"").split(";")[0].trim().toLowerCase()!=="application/json")throw invalid();
 let raw:unknown;try{raw=JSON.parse(await limitedText(request));}catch{throw invalid();}
 if(!raw||typeof raw!=="object"||Array.isArray(raw)||!["amountWon,assertion,orderId","amountWon,assertion,orderId,reviewId"].includes(Object.keys(raw).sort().join(",")))throw invalid();
 const {orderId,amountWon,assertion,reviewId}=raw as Record<string,unknown>;
 if(typeof orderId!=="string"||!UUID.test(orderId)||typeof amountWon!=="number"||!Number.isSafeInteger(amountWon)||amountWon<=0||assertion!=="MATCHED_TIMELY_UNUSED_DEPOSIT"||(reviewId!==undefined&&(typeof reviewId!=="string"||!UUID.test(reviewId))))throw invalid();
 const data=await deps.tx(async tx=>{
 const admin=await requireAdminInTx(tx,session,"BANK_RECEIPT_APPROVE",deps.allowPasswordOnly,true);if(!admin)return null;
 const recorder=await requireAdminInTx(tx,session,"BANK_RECEIPT_RECORD",deps.allowPasswordOnly,true);if(!recorder||recorder.id!==admin.id)return null;
 return attestManualReceiptInTx(tx,admin.id,orderId,deps.accountAlias(),amountWon,typeof reviewId==="string"?reviewId:undefined);
 });
 return data===null?unauthorized():response(data,200);
 }catch(e){return failure(e);}
}

export async function handleAmountReview(request:Request,deps:TransferAdminDeps):Promise<Response>{
 try{
 if(!deps.enabled()||!deps.allowPasswordOnly)return unavailable();
 if(request.method!=="POST")throw invalid();
 csrf(request,deps);const session=token(request);if(!isValidToken(session))return unauthorized();
 if((request.headers.get("content-type")??"").split(";")[0].trim().toLowerCase()!=="application/json")throw invalid();
 let raw:unknown;try{raw=JSON.parse(await limitedText(request));}catch{throw invalid();}
 const input=parseAmountReview(raw);
 const data=await deps.tx(async tx=>{
 const admin=await requireAdminInTx(tx,session,"BANK_RECEIPT_RECORD",deps.allowPasswordOnly,true);if(!admin)return null;
 if(input.action==="claim_return"||input.action==="verify_return"){
 const actor=await requireAdminInTx(tx,session,input.action==="claim_return"?"REFUND_APPROVE":"REFUND_VERIFY",deps.allowPasswordOnly,true);if(!actor||actor.id!==admin.id)return null;
 }
 return saveAmountReview(tx,admin.id,input);
 });
 return data===null?unauthorized():response(data,200);
 }catch(e){return failure(e);}
}
