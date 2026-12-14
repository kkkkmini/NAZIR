import type { SqlExecutor } from "../db/sql";
import { AppError } from "../lib/errors";
import { lockOrderForPayment, UUID } from "../payments/tx-common";
import { lockSeatsSorted } from "../booking/locks";

const invalid = () => new AppError("VALIDATION_FAILED", "회차와 티켓 번호를 확인해 주세요.");
type AdmissionRow = {
  id: string; order_id: string; order_item_id: string; session_seat_id: string;
  show_session_id: string; ticket_number: string; ticket_status: string;
  order_status: string; seat_status: string; sold_order_item_id: string | null;
  sales_status: string; show_status: string; seat_label: string | null;
  order_number: string; used_at: Date | null;
};
export type OnlineAdmissionState = "READY" | "ALREADY_ADMITTED" | "INVALID" | "WRONG_SESSION" | "CANCELED_SESSION" | "OWNERSHIP_MISMATCH";
export function onlineAdmissionState(row: AdmissionRow, sessionId: string): OnlineAdmissionState {
  if (row.show_session_id !== sessionId) return "WRONG_SESSION";
  if (row.sales_status === "CANCELED" || row.show_status !== "PUBLISHED") return "CANCELED_SESSION";
  if (row.ticket_status !== "ISSUED" && row.ticket_status !== "USED") return "INVALID";
  if (row.order_status !== "PAID" || row.seat_status !== "SOLD" || row.sold_order_item_id !== row.order_item_id) return "OWNERSHIP_MISMATCH";
  return row.ticket_status === "USED" ? "ALREADY_ADMITTED" : "READY";
}
const SELECT = `SELECT t.id, i.order_id, t.order_item_id, t.session_seat_id, ss.show_session_id,
 t.ticket_number,t.status AS ticket_status,o.status AS order_status,ss.status AS seat_status,
 ss.sold_order_item_id,s.sales_status,sh.status AS show_status,st.seat_label,o.order_number,t.used_at
 FROM tickets t JOIN order_items i ON i.id=t.order_item_id
 JOIN orders o ON o.id=i.order_id JOIN session_seats ss ON ss.id=t.session_seat_id
 JOIN show_sessions s ON s.id=ss.show_session_id JOIN shows sh ON sh.id=s.show_id
 JOIN seats st ON st.id=ss.seat_id`;

function safe(row: AdmissionRow, sessionId: string) {
  return { state: onlineAdmissionState(row,sessionId), seatLabel:row.seat_label, sessionId:row.show_session_id, orderNumber:row.order_number, usedAt:row.used_at };
}
function validate(sessionId: string, ticketNumber: string) {
  if (!UUID.test(sessionId) || typeof ticketNumber !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(ticketNumber)) throw invalid();
}

/** Internal core only: call after same-transaction field-role authorization and signed-QR or manual lookup validation. */
export async function inspectOnlineTicket(tx: SqlExecutor, sessionId: string, ticketNumber: string) {
  validate(sessionId,ticketNumber);
  const [row]=await tx<AdmissionRow>(SELECT+" WHERE t.ticket_number=$1",[ticketNumber]);
  return row ? safe(row,sessionId) : {state:"INVALID" as const};
}

/** Same transaction as authorization, READ COMMITTED. Never call from an unauthenticated route.
 * Lock order: quota -> order -> seat -> ticket, consistent with booking/refund writers.
 * Admission window and operator assignment must be checked by the future route before activation.
 * ISSUED -> USED also means the paper ticket was handed over under the agreed combined desk flow.
 * Repeated requests never increment attendance twice; audit contains no QR or PII. */
export async function admitOnlineTicket(tx: SqlExecutor, adminId: string, sessionId: string, ticketNumber: string) {
  validate(sessionId,ticketNumber);
  if (!UUID.test(adminId)) throw invalid();
  const [ref]=await tx<AdmissionRow>(SELECT+" WHERE t.ticket_number=$1",[ticketNumber]);
  if (!ref) return {state:"INVALID" as const,changed:false};
  if (ref.show_session_id!==sessionId) return {...safe(ref,sessionId),changed:false};
  const order=await lockOrderForPayment(tx,ref.order_id);
  if (!order) return {state:"INVALID" as const,changed:false};
  const seats=await lockSeatsSorted(tx,[ref.session_seat_id]);
  if (seats.length!==1) return {state:"INVALID" as const,changed:false};
  const [locked]=await tx<AdmissionRow>(SELECT+" WHERE t.id=$1::uuid FOR UPDATE OF t",[ref.id]);
  if (!locked) return {state:"INVALID" as const,changed:false};
  const result=safe(locked,sessionId);
  if(result.state!=="READY")return {...result,changed:false};
  const [used]=await tx<{used_at:Date}>(`UPDATE tickets SET status='USED',used_at=clock_timestamp(),updated_at=clock_timestamp()
   WHERE id=$1::uuid AND status='ISSUED' AND used_at IS NULL RETURNING used_at`,[locked.id]);
  if(!used)throw new AppError("INVALID_STATE_TRANSITION","티켓 상태가 변경되었습니다. 다시 확인해 주세요.");
  await tx(`INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,before_data,after_data)
   VALUES($1::uuid,'FIELD_ADMIT_ONLINE','TICKET',$2::uuid,jsonb_build_object('status','ISSUED'),jsonb_build_object('status','USED','sessionId',$3::text,'paperTicketHandedOver',true)) RETURNING id`,[adminId,locked.id,sessionId]);
  return {...result,state:"ADMITTED" as const,usedAt:used.used_at,changed:true};
}

/** Bounded by the session's physical seats; excludes void/history and contains no names, phones or QR data.
 * Count and seat map derive from one SQL snapshot. Invitation/on-site admissions require their own source. */
export async function readOnlineAdmissionRoster(tx:SqlExecutor,sessionId:string) {
  if(!UUID.test(sessionId))throw invalid();
  const rows=await tx<{seatId:string;seatKey:string;seatLabel:string|null;status:string;orderNumber:string;usedAt:Date|null}>(`
   SELECT ss.id AS "seatId",st.svg_seat_id AS "seatKey",st.seat_label AS "seatLabel",t.status,o.order_number AS "orderNumber",t.used_at AS "usedAt"
   FROM tickets t JOIN order_items i ON i.id=t.order_item_id JOIN orders o ON o.id=i.order_id
   JOIN session_seats ss ON ss.id=t.session_seat_id JOIN seats st ON st.id=ss.seat_id
   WHERE ss.show_session_id=$1::uuid AND ss.status='SOLD' AND ss.sold_order_item_id=i.id AND o.status='PAID'
   AND t.status IN ('ISSUED','USED') ORDER BY st.row_label,st.seat_number,ss.id`,[sessionId]);
  const admitted=rows.filter(r=>r.status==="USED").length;
  return {sessionId,issued:rows.length,admitted,notAdmitted:rows.length-admitted,rows};
}
