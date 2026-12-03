/** Phase 1 ordinary refund intake only. No PG evidence, fee calculation or settlement.
 * Authenticated operator records actual support receipt and confirms every selected physical ticket is unused.
 * The immutable audit entry is tied to the immutable refund and its selected refund_items.
 */
import type {SqlExecutor} from "../db/sql";
import {AppError} from "../lib/errors";
import {UUID} from "./queries";
const channels=["KAKAO_CHANNEL","EMAIL"] as const;
const physical=["NOT_COLLECTED_CONFIRMED","RECOVERED_AND_INVALIDATED"] as const;
export interface Intake {receivedAt:string;channel:typeof channels[number];physicalStatus:typeof physical[number];customerVerified:true}
const invalid=()=>new AppError("VALIDATION_FAILED","환불 접수 확인 형식이 올바르지 않습니다.");
const conflict=(reason:string)=>new AppError("INVALID_STATE_TRANSITION","환불 접수 또는 미사용 여부 확인이 필요합니다.",{reason});
export function parseSeatRefundIntake(value:unknown):Intake{
 if(!value||typeof value!=="object"||Array.isArray(value)||Object.keys(value).length!==4)throw invalid();
 const {receivedAt,channel,physicalStatus,customerVerified}=value as Record<string,unknown>;
 if(typeof receivedAt!=="string"||!Number.isFinite(Date.parse(receivedAt))||new Date(receivedAt).toISOString()!==receivedAt||
   !channels.includes(channel as Intake["channel"])||!physical.includes(physicalStatus as Intake["physicalStatus"])||customerVerified!==true)throw invalid();
 return {receivedAt,channel:channel as Intake["channel"],physicalStatus:physicalStatus as Intake["physicalStatus"],customerVerified:true};
}
async function lockedRefund(tx:SqlExecutor,id:string){
 if(!UUID.test(id))throw invalid();
 const [ref]=await tx<{order_id:string;payment_id:string}>("SELECT order_id,payment_id FROM refunds WHERE id=$1::uuid",[id]);
 if(!ref)throw new AppError("NOT_FOUND","환불 요청을 찾을 수 없습니다.");
 await tx("SELECT id FROM orders WHERE id=$1::uuid FOR UPDATE",[ref.order_id]);
 await tx("SELECT id FROM payments WHERE id=$1::uuid FOR UPDATE",[ref.payment_id]);
 const [r]=await tx<{refund_type:string;status:string}>("SELECT refund_type,status FROM refunds WHERE id=$1::uuid FOR UPDATE",[id]);
 if(!r)throw new AppError("NOT_FOUND","환불 요청을 찾을 수 없습니다.");
 return r;
}
async function verifyIntake(tx:SqlExecutor,id:string,intake:Intake){
 const [row]=await tx<{eligible:boolean;items:number;eligible_items:number;ticket_ids:string[]}>(`SELECT
  (o.status='PAID' AND o.paid_at IS NOT NULL AND $2::timestamptz>=o.paid_at AND $2::timestamptz<ss.starts_at AND $2::timestamptz<=clock_timestamp()) AS eligible,
  count(ri.id)::int AS items,
  array_agg(k.id ORDER BY k.id) AS ticket_ids,
  count(ri.id) FILTER(WHERE k.status='ISSUED' AND s.status='SOLD' AND s.sold_order_item_id=i.id AND ri.amount=i.price)::int AS eligible_items
  FROM refunds r JOIN orders o ON o.id=r.order_id JOIN show_sessions ss ON ss.id=o.show_session_id
  JOIN refund_items ri ON ri.refund_id=r.id JOIN order_items i ON i.id=ri.order_item_id
  JOIN session_seats s ON s.id=i.session_seat_id LEFT JOIN tickets k ON k.order_item_id=i.id
  WHERE r.id=$1::uuid GROUP BY o.status,o.paid_at,ss.starts_at`,[id,intake.receivedAt]);
 if(!row?.eligible)throw conflict("RECEIPT_TIME_NOT_ELIGIBLE");
 if(!row.items||row.items!==row.eligible_items)throw conflict("TICKET_NOT_ELIGIBLE");
 return row.ticket_ids;
}
async function priorIntake(tx:SqlExecutor,id:string){
 const rows=await tx<{after_data:unknown}>("SELECT after_data FROM admin_audit_logs WHERE target_type='REFUND' AND target_id=$1::uuid AND action='SEAT_REFUND_INTAKE' ORDER BY created_at,id LIMIT 2",[id]);
 if(rows.length>1)throw conflict("DUPLICATE_INTAKE");
 if (!rows.length) return null;
 const entry = rows[0].after_data;
 if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw conflict("INVALID_INTAKE_EVIDENCE");
 const {ticketIds, ...input} = entry as Record<string,unknown>;
 return {input:parseSeatRefundIntake(input),ticketIds};

}
export async function recordSeatRefundIntake(tx:SqlExecutor,id:string,adminId:string,value:unknown){
 const input=parseSeatRefundIntake(value),r=await lockedRefund(tx,id);
 if(r.refund_type!=="SEAT"||r.status!=="REQUESTED")throw conflict("REFUND_NOT_REQUESTED");
 const existing=await priorIntake(tx,id);
 if(existing){
   if(existing.input.receivedAt!==input.receivedAt||existing.input.channel!==input.channel||existing.input.physicalStatus!==input.physicalStatus)throw conflict("INTAKE_ALREADY_RECORDED");
   return {id,recorded:true,changed:false};
 }
 const ticketIds = await verifyIntake(tx,id,input);
 await tx("INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,after_data) VALUES($1::uuid,'SEAT_REFUND_INTAKE','REFUND',$2::uuid,$3::jsonb) RETURNING id",[adminId,id,JSON.stringify({...input,ticketIds})]);
 return {id,recorded:true,changed:true};
}
/** HTTP approval guard only. A historical unverified request must be reviewed, not silently approved. */
export async function requireSeatRefundIntake(tx:SqlExecutor,id:string){
 const r=await lockedRefund(tx,id);
 if(r.refund_type!=="SEAT")return;
 await verifyRecordedSeatIntake(tx,id);
}
/** Caller already holds quota/order/payment/refund locks in the settlement path. */
export async function verifyRecordedSeatIntake(tx:SqlExecutor,id:string){
 const intake=await priorIntake(tx,id);
 if(!intake)throw conflict("INTAKE_REQUIRED");
 const ticketIds = await verifyIntake(tx,id,intake.input);
 const recorded = intake.ticketIds;
 if (recorded !== undefined &&
     (!Array.isArray(recorded) || recorded.length !== ticketIds.length ||
      ticketIds.some((ticketId, index) => ticketId !== recorded[index]))) {
   throw conflict("TICKET_EVIDENCE_CHANGED");
 }
}
