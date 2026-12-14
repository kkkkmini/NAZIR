import type { SqlExecutor } from '../db/sql';
import { AppError } from '../lib/errors';
import { SALES_CUTOFF_SQL } from '../catalog/sales-cutoff';
import { UUID } from './queries';
export type SeatAction='SEAT_BLOCK'|'SEAT_UNBLOCK';
export function seatConflict(reason:string):AppError{return new AppError('INVALID_STATE_TRANSITION','현재 좌석 상태에서는 작업할 수 없습니다.',{reason});}
/** Only collect expired PENDING orders. No locks here: expireOrder must acquire quota/order locks first. */
export async function expiredSeatOrder(tx:SqlExecutor,id:string):Promise<string|null>{
  const [row]=await tx<{id:string}>(`SELECT o.id FROM seat_holds h JOIN orders o ON o.id=h.order_id WHERE h.session_seat_id=$1::uuid AND h.status='ACTIVE' AND o.status='PENDING' AND o.hold_expires_at<=clock_timestamp()`,[id]);
  return row?.id??null;
}
/** Caller authenticates and authorizes in this same transaction. Never edits another order's hold. */
export async function changeSeat(tx:SqlExecutor,id:string,action:SeatAction,adminId:string,reason?:string){
  if(!UUID.test(id))throw new AppError('VALIDATION_FAILED','좌석 식별자가 올바르지 않습니다.');
  const release = action === 'SEAT_UNBLOCK';
  reason = reason?.trim();
  if ((release || reason!==undefined) && (!reason || reason.length<2 || reason.length > 200 || /[\x00-\x1f\x7f]/u.test(reason))) {
    throw new AppError('VALIDATION_FAILED','좌석 변경 사유를 2~200자로 입력해 주세요.');
  }
  const [seat]=await tx<{status:string;sold_order_item_id:string|null;reserve_release_eligible:boolean;field_kind:string|null}>(`SELECT status,sold_order_item_id,reserve_release_eligible,field_kind FROM session_seats WHERE id=$1::uuid FOR UPDATE`,[id]);
  if(!seat)throw new AppError('NOT_FOUND','좌석을 찾을 수 없습니다.');
  const from=action==='SEAT_BLOCK'?'AVAILABLE':'BLOCKED';const to=action==='SEAT_BLOCK'?'BLOCKED':'AVAILABLE';
  if(seat.field_kind)throw seatConflict('FIELD_ALLOCATION');
  if(seat.sold_order_item_id!==null)throw seatConflict('SOLD');
  // Inspect all live holds after the seat lock. Never acquire an order lock in this transaction.
  const holds=await tx(`SELECT id FROM seat_holds WHERE session_seat_id=$1::uuid AND status IN ('ACTIVE','CONFIRMING')`,[id]);
  if(holds.length)throw seatConflict('LIVE_HOLD');
  if(seat.status===to)return {id,status:to,changed:false};
  if(seat.status!==from)throw seatConflict(seat.status);
  if (release) {
    if (!seat.reserve_release_eligible) {
      // Only a proven operator-origin block can be reversed without reserve approval.
      // A seeded/structural/unknown blocked seat stays closed.
      const [last]=await tx<{operator_block:boolean}>(`SELECT (actor_type='ADMIN' AND admin_id IS NOT NULL AND from_status='AVAILABLE' AND to_status='BLOCKED') AS operator_block FROM seat_status_logs WHERE session_seat_id=$1::uuid ORDER BY created_at DESC,id DESC LIMIT 1`,[id]);
      if(last?.operator_block!==true)throw seatConflict('RESERVE_NOT_APPROVED');
    }
    const [sale] = await tx<{open:boolean}>(`SELECT (sh.status='PUBLISHED' AND ss.sales_status='ON_SALE'
      AND (sh.sales_opens_at IS NULL OR sh.sales_opens_at<=c.t)
      AND (sh.sales_closes_at IS NULL OR c.t<sh.sales_closes_at)
      AND c.t<ss.starts_at-${SALES_CUTOFF_SQL}) AS open
      FROM session_seats s JOIN show_sessions ss ON ss.id=s.show_session_id JOIN shows sh ON sh.id=ss.show_id
      CROSS JOIN (SELECT clock_timestamp() AS t) c WHERE s.id=$1::uuid`, [id]);
    if (!sale?.open) throw seatConflict('SALES_NOT_OPEN');
  }
  const changed=await tx(`UPDATE session_seats SET status=$2,reserve_release_eligible=false,updated_at=clock_timestamp() WHERE id=$1::uuid AND status=$3 AND sold_order_item_id IS NULL RETURNING id`,[id,to,from]);
  if(changed.length!==1)throw seatConflict('CONCURRENT_CHANGE');
  await tx(`INSERT INTO seat_status_logs (session_seat_id,from_status,to_status,actor_type,admin_id) VALUES ($1::uuid,$2,$3,'ADMIN',$4::uuid) RETURNING id`,[id,from,to,adminId]);
  await tx(`INSERT INTO admin_audit_logs (admin_id,action,target_type,target_id,before_data,after_data) VALUES ($1::uuid,$2,'SESSION_SEAT',$3::uuid,jsonb_build_object('status',$4::text),jsonb_strip_nulls(jsonb_build_object('status',$5::text,'reason',$6::text))) RETURNING id`,[adminId,action,id,from,to,reason??null]);
  return {id,status:to,changed:true};
}
