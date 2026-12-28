import type { SqlExecutor } from "../db/sql";
import { AppError } from "../lib/errors";
import { lockSeatsSorted } from "../booking/locks";
import { lockOrderForPayment, lockOrderPayments, UUID } from "../payments/tx-common";
import { newTicketNumber } from "../payments/records";

export type SeatMoveInput = {orderItemId:string; fromSeatId:string; toSeatId:string; reason:string};
const invalid=()=>new AppError("VALIDATION_FAILED","좌석 변경 요청을 확인해 주세요.");
const conflict=(reason:string)=>new AppError("INVALID_STATE_TRANSITION","현재 좌석 상태에서는 변경할 수 없습니다. 예매 정보를 새로고침해 주세요.",{reason});
export function parseSeatMove(raw:unknown):SeatMoveInput {
  if(!raw||typeof raw!=="object"||Array.isArray(raw))throw invalid();
  const {orderItemId,fromSeatId,toSeatId,reason}=raw as Record<string,unknown>;
  if(Object.keys(raw).length!==4||typeof orderItemId!=="string"||typeof fromSeatId!=="string"||typeof toSeatId!=="string"||
    ![orderItemId,fromSeatId,toSeatId].every(v=>UUID.test(v))||fromSeatId===toSeatId||typeof reason!=="string"||
    reason.trim().length<2||reason.trim().length>200||/[\x00-\x1f\x7f]/u.test(reason))throw invalid();
  return {orderItemId,fromSeatId,toSeatId,reason:reason.trim()};
}

/** Lock quota -> order -> payment -> seats (sorted) -> hold/ticket. No network or money changes. */
export async function movePaidSeat(tx:SqlExecutor,orderId:string,input:SeatMoveInput,adminId:string){
  const {orderItemId,fromSeatId,toSeatId,reason}=parseSeatMove(input);
  if(!UUID.test(orderId))throw invalid();
  const order=await lockOrderForPayment(tx,orderId);
  if(!order)throw new AppError("NOT_FOUND","예매를 찾을 수 없습니다.");
  if(order.snapshot.status!=="PAID")throw conflict("ORDER_NOT_PAID");
  const payments=await lockOrderPayments(tx,orderId);
  if(!payments.some(p=>p.id===order.snapshot.confirmedPaymentId&&p.role==="PRIMARY"&&p.status==="SUCCEEDED"))throw conflict("PAYMENT_NOT_CONFIRMED");
  const [item]=await tx<{seatId:string;ticketNumber:string;ticketStatus:string;holdStatus:string}>(`SELECT i.session_seat_id AS "seatId",t.ticket_number AS "ticketNumber",t.status AS "ticketStatus",h.status AS "holdStatus"
    FROM order_items i LEFT JOIN tickets t ON t.order_item_id=i.id LEFT JOIN seat_holds h ON h.order_item_id=i.id
    WHERE i.id=$1::uuid AND i.order_id=$2::uuid`,[orderItemId,orderId]);
  if(!item)throw new AppError("NOT_FOUND","예매 좌석을 찾을 수 없습니다.");
  if(item.seatId!==fromSeatId)throw conflict("STALE_SOURCE");
  if(item.ticketStatus!=="ISSUED"||item.holdStatus!=="CONVERTED")throw conflict("TICKET_NOT_ISSUED");
  if((await tx(`SELECT 1 FROM refunds r WHERE r.order_id=$1::uuid AND r.status IN ('REQUESTED','VERIFYING')
    UNION ALL SELECT 1 FROM refund_items ri WHERE ri.order_item_id=$2::uuid LIMIT 1`,[orderId,orderItemId])).length)throw conflict("REFUND_IN_PROGRESS");
  if((await tx("SELECT 1 FROM order_items WHERE order_id=$1::uuid AND session_seat_id=$2::uuid",[orderId,toSeatId])).length)throw conflict("ORDER_ALREADY_HAS_SEAT");
  const seats=await lockSeatsSorted(tx,[fromSeatId,toSeatId]);
  const from=seats.find(s=>s.id===fromSeatId),to=seats.find(s=>s.id===toSeatId);
  if(!from||!to||from.showSessionId!==order.showSessionId||to.showSessionId!==order.showSessionId)throw conflict("DIFFERENT_SESSION");
  // Compare catalog price, not the discounted order-item price.
  if(from.price!==to.price)throw conflict("DIFFERENT_PRICE");
  if(from.status!=="SOLD"||from.soldOrderItemId!==orderItemId||to.status!=="AVAILABLE"||to.soldOrderItemId!==null)throw conflict("SEAT_UNAVAILABLE");
  if((await tx("SELECT 1 FROM seat_holds WHERE session_seat_id=$1::uuid AND status IN ('ACTIVE','CONFIRMING')",[toSeatId])).length)throw conflict("LIVE_HOLD");
  const [session]=await tx<{open:boolean}>(`SELECT (sales_status<>'CANCELED' AND starts_at>clock_timestamp()) AS open FROM show_sessions WHERE id=$1::uuid`,[order.showSessionId]);
  if(!session?.open)throw conflict("SESSION_STARTED_OR_CANCELED");
  const labels=await tx<{id:string;label:string}>(`SELECT ss.id,coalesce(s.seat_label,s.svg_seat_id) AS label FROM session_seats ss JOIN seats s ON s.id=ss.seat_id WHERE ss.id IN ($1::uuid,$2::uuid)`,[fromSeatId,toSeatId]);
  const fromLabel=labels.find(s=>s.id===fromSeatId)!.label,toLabel=labels.find(s=>s.id===toSeatId)!.label;
  const ticketNumber=newTicketNumber();
  // Append history first: the DB guard only permits this exact audited reassignment in this transaction.
  await tx(`INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,before_data,after_data)
    VALUES($1::uuid,'SEAT_MOVE','ORDER',$2::uuid,jsonb_build_object('itemId',$3::text,'seatId',$4::text,'status',$5::text,'ticketNumber',$6::text),
    jsonb_build_object('itemId',$3::text,'seatId',$7::text,'status',$8::text,'ticketNumber',$9::text,'reason',$10::text)) RETURNING id`,
    [adminId,orderId,orderItemId,fromSeatId,fromLabel,item.ticketNumber,toSeatId,toLabel,ticketNumber,reason]);
  const requireOne=(rows:unknown[])=>{if(rows.length!==1)throw conflict("CONCURRENT_CHANGE");};
  requireOne(await tx("UPDATE session_seats SET status='AVAILABLE',sold_order_item_id=NULL,updated_at=clock_timestamp() WHERE id=$1::uuid AND status='SOLD' AND sold_order_item_id=$2::uuid RETURNING id",[fromSeatId,orderItemId]));
  requireOne(await tx("UPDATE order_items SET session_seat_id=$1::uuid,original_seat_label=coalesce(original_seat_label,$2) WHERE id=$3::uuid AND session_seat_id=$4::uuid RETURNING id",[toSeatId,fromLabel,orderItemId,fromSeatId]));
  requireOne(await tx("UPDATE tickets SET ticket_number=$1,qr_token_hash=NULL,issued_at=clock_timestamp(),updated_at=clock_timestamp() WHERE order_item_id=$2::uuid AND session_seat_id=$3::uuid AND status='ISSUED' AND ticket_number=$4 RETURNING id",[ticketNumber,orderItemId,toSeatId,item.ticketNumber]));
  requireOne(await tx("UPDATE session_seats SET status='SOLD',sold_order_item_id=$1::uuid,updated_at=clock_timestamp() WHERE id=$2::uuid AND status='AVAILABLE' AND sold_order_item_id IS NULL RETURNING id",[orderItemId,toSeatId]));
  await tx(`INSERT INTO seat_status_logs(session_seat_id,from_status,to_status,actor_type,admin_id)
    VALUES($1::uuid,'SOLD','AVAILABLE','ADMIN',$3::uuid),($2::uuid,'AVAILABLE','SOLD','ADMIN',$3::uuid) RETURNING id`,[fromSeatId,toSeatId,adminId]);
  return {from:fromLabel,to:toLabel,ticketNumber};
}
