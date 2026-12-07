import type { SqlExecutor } from "../db/sql";
import { AppError } from "../lib/errors";
import { lockOrderForPayment,lockOrderPayments,UUID } from "../payments/tx-common";
import { lockBookingSession } from "./session-lock";
import { runBookingTx,type BookingTxDeps } from "./tx";
import { lockSeatsSorted } from "./locks";
import {requireKakaoBookingIdentity} from "./manual-transfer-customer";

/** Internal domain operation. Caller must authenticate; not an HTTP route and does NOT approve a payment. */
export async function reportTransferInTx(tx:SqlExecutor,orderId:string,subjectId:string){
 if(!UUID.test(orderId))throw new AppError("VALIDATION_FAILED","주문번호를 확인해 주세요.");
 const [ref]=await tx<{identity_subject_id:string}>(`SELECT identity_subject_id FROM orders WHERE id=$1::uuid`,[orderId]);
 if(!ref||ref.identity_subject_id!==subjectId)throw new AppError("NOT_FOUND","주문을 찾을 수 없습니다.");
 const locked=await lockOrderForPayment(tx,orderId);
 if(!locked||locked.identitySubjectId!==subjectId)throw new AppError("NOT_FOUND","주문을 찾을 수 없습니다.");
 const [row]=await tx<{payment_mode:string;status:string;deposit_reported_at:Date|null}>(`SELECT payment_mode,status,deposit_reported_at FROM orders WHERE id=$1::uuid`,[orderId]);
 if(row.payment_mode!=="MANUAL_TRANSFER"||row.status!=="PENDING")throw new AppError("INVALID_STATE_TRANSITION","입금 신고를 할 수 없는 주문입니다.");
 if(row.deposit_reported_at)return {orderId,reportedAt:row.deposit_reported_at.toISOString(),changed:false};
 if((await lockOrderPayments(tx,orderId)).length)throw new AppError("INVALID_STATE_TRANSITION","결제 원장 검토가 필요합니다.");
 const items=await tx<{id:string;session_seat_id:string}>(`SELECT id,session_seat_id FROM order_items WHERE order_id=$1::uuid ORDER BY session_seat_id`,[orderId]);
 if(!items.length)throw new AppError("INVALID_STATE_TRANSITION","좌석을 확인할 수 없습니다.");
 const seats=await lockSeatsSorted(tx,items.map(x=>x.session_seat_id));
 if(seats.length!==items.length||seats.some(x=>x.status!=="AVAILABLE"||x.showSessionId!==locked.showSessionId||x.soldOrderItemId!==null))throw new AppError("SEAT_UNAVAILABLE","좌석을 확인할 수 없습니다.");
 const holds=await tx<{id:string;order_item_id:string;session_seat_id:string;status:string}>(`SELECT id,order_item_id,session_seat_id,status FROM seat_holds WHERE order_id=$1::uuid AND status IN ('ACTIVE','CONFIRMING') ORDER BY id FOR UPDATE`,[orderId]);
 if(holds.length!==items.length||holds.some(h=>h.status!=="ACTIVE")||items.some(i=>!holds.some(h=>h.order_item_id===i.id&&h.session_seat_id===i.session_seat_id)))throw new AppError("INVALID_STATE_TRANSITION","좌석 점유를 확인할 수 없습니다.");
 // One decision timestamp AFTER all locks; check at SQL precision, no client-controlled time.
 const [updated]=await tx<{deposit_reported_at:Date}>(`WITH decision AS MATERIALIZED (SELECT clock_timestamp() AS t) UPDATE orders o SET deposit_reported_at=d.t,updated_at=d.t FROM decision d WHERE o.id=$1::uuid AND o.status='PENDING' AND o.deposit_reported_at IS NULL AND d.t<o.hold_expires_at RETURNING o.deposit_reported_at`,[orderId]);
 if(!updated)throw new AppError("HOLD_EXPIRED","좌석 보호 시간이 종료되었습니다. 이미 입금했다면 관리자에게 문의해 주세요.");
 const converted=await tx<{id:string}>(`UPDATE seat_holds SET status='CONFIRMING',updated_at=clock_timestamp() WHERE order_id=$1::uuid AND status='ACTIVE' RETURNING id`,[orderId]);
 if(converted.length!==holds.length)throw new Error("manual transfer report lost holds");
 return {orderId,reportedAt:updated.deposit_reported_at.toISOString(),changed:true};
}
export async function reportTransfer(deps:BookingTxDeps,orderId:string,session:{tokenHash:string;bindingHash:string}){
 return runBookingTx(deps,{name:"transfer.report",fn:async tx=>{
 const s=await lockBookingSession(tx,session.tokenHash,session.bindingHash);
 if(s.purpose!=="BOOKING")throw new AppError("SESSION_PURPOSE_MISMATCH","예매 인증이 필요합니다.");
 await requireKakaoBookingIdentity(tx,s);
 return reportTransferInTx(tx,orderId,s.identity_subject_id);
 }});
}
