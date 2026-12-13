import type {SqlExecutor} from "../db/sql";
import type {Keyring} from "../lib/secrets";
import {decryptPii} from "../lib/crypto/pii";
export type SnapshotTab={name:string;rows:string[][]};
export type EmergencySnapshot={asOf:string;tabs:SnapshotTab[]};
const rows=(input:unknown,cols:number):string[][]=>{
 if(!Array.isArray(input)||input.length>5000)throw Error("BACKUP_ROW_LIMIT");
 return input.map(r=>{if(!Array.isArray(r)||r.length!==cols||r.some(x=>x!==null&&typeof x!=="string"&&typeof x!=="number"&&typeof x!=="boolean"))throw Error("BACKUP_ROW_INVALID");return r.map(x=>x==null?"":String(x));});
};
/** One statement MVCC snapshot, scoped to explicitly approved show. No secrets, raw audit JSON or bank account information. */
export async function readEmergencySnapshot(tx:SqlExecutor,showId:string,keys:Keyring|null):Promise<EmergencySnapshot>{
 const [x]=await tx<{asOf:Date;showExists:boolean;orders:unknown;seats:unknown;items:unknown;receipts:unknown;refunds:unknown;audit:unknown}>(`WITH sessions AS(SELECT id,starts_at,sales_status FROM show_sessions WHERE show_id=$1::uuid),
 orders_scope AS(SELECT o.* FROM orders o JOIN sessions ss ON ss.id=o.show_session_id WHERE o.payment_mode='MANUAL_TRANSFER'),
 order_rows AS(SELECT jsonb_build_array(o.id,o.order_number,o.status,ss.starts_at,o.total_amount::text,o.created_at,o.deposit_due_at,o.hold_expires_at,o.deposit_reported_at,o.paid_at,CASE WHEN $2::boolean THEN o.customer_name END,CASE WHEN $2::boolean THEN o.customer_phone END,CASE WHEN $2::boolean THEN o.deposit_sender_name END) AS row FROM orders_scope o JOIN sessions ss ON ss.id=o.show_session_id ORDER BY o.created_at,o.id LIMIT 5001),
 seat_rows AS(SELECT jsonb_build_array(ss.id,ss.starts_at,s.seat_label,s.svg_seat_id,ss.sales_status,st.status,h.status,CASE WHEN h.status IN ('ACTIVE','CONFIRMING') THEN held.order_number ELSE sold.order_number END,held.hold_expires_at,st.price::text) AS row FROM sessions ss JOIN session_seats st ON st.show_session_id=ss.id JOIN seats s ON s.id=st.seat_id LEFT JOIN seat_holds h ON h.session_seat_id=st.id AND h.status IN ('ACTIVE','CONFIRMING') LEFT JOIN orders_scope held ON held.id=h.order_id LEFT JOIN order_items oi ON oi.id=st.sold_order_item_id LEFT JOIN orders_scope sold ON sold.id=oi.order_id ORDER BY ss.starts_at,s.seat_label,st.id LIMIT 5001),
 item_rows AS(SELECT jsonb_build_array(o.order_number,i.id,s.seat_label,st.show_session_id,i.price::text,t.ticket_number,t.status,t.issued_at,t.used_at,t.voided_at) AS row FROM orders_scope o JOIN order_items i ON i.order_id=o.id JOIN session_seats st ON st.id=i.session_seat_id JOIN seats s ON s.id=st.seat_id LEFT JOIN tickets t ON t.order_item_id=i.id ORDER BY o.order_number,i.id LIMIT 5001),
 receipt_rows AS(SELECT jsonb_build_array(p.id,o.order_number,coalesce(b.id,m.id),CASE WHEN b.id IS NOT NULL THEN '은행 거래 기록' WHEN m.id IS NOT NULL THEN '관리자 확인' ELSE '미연결' END,p.status,p.approved_amount::text,p.refunded_amount::text,coalesce(b.received_at,m.approved_at),p.approved_at,a.name) AS row FROM orders_scope o JOIN payments p ON p.order_id=o.id AND p.provider='MANUAL_TRANSFER' LEFT JOIN bank_receipts b ON b.id=p.bank_receipt_id LEFT JOIN manual_payment_attestations m ON m.id=p.manual_attestation_id LEFT JOIN admins a ON a.id=coalesce(b.verified_by_admin_id,m.approved_by_admin_id) ORDER BY o.order_number,p.id LIMIT 5001),
 refund_rows AS(SELECT jsonb_build_array(r.id,o.order_number,r.refund_type,r.status,r.total_amount::text,r.created_at,r.customer_seats_released_at,r.verified_at,r.completed_at,a.name,p.id) AS row FROM refunds r JOIN orders_scope o ON o.id=r.order_id JOIN payments p ON p.id=r.payment_id LEFT JOIN admins a ON a.id=r.requested_by_admin_id WHERE r.provider='MANUAL_TRANSFER' ORDER BY r.created_at,r.id LIMIT 5001),
 audit_rows AS(SELECT jsonb_build_array(l.id,l.created_at,a.name,l.action,l.target_type,l.target_id,coalesce(o.order_number,ro.order_number)) AS row FROM admin_audit_logs l LEFT JOIN admins a ON a.id=l.admin_id LEFT JOIN orders_scope o ON l.target_type='ORDER' AND o.id=l.target_id LEFT JOIN refunds r ON l.target_type='REFUND' AND r.id=l.target_id LEFT JOIN orders_scope ro ON ro.id=r.order_id WHERE o.id IS NOT NULL OR ro.id IS NOT NULL OR (l.target_type='SESSION_SEAT' AND EXISTS(SELECT 1 FROM session_seats s JOIN sessions ss ON ss.id=s.show_session_id WHERE s.id=l.target_id)) OR (l.target_type='SHOW_SESSION' AND l.target_id IN(SELECT id FROM sessions)) ORDER BY l.created_at,l.id LIMIT 5001)
 SELECT statement_timestamp() AS "asOf",EXISTS(SELECT 1 FROM shows WHERE id=$1::uuid) AS "showExists",
 coalesce((SELECT jsonb_agg(row) FROM order_rows),'[]'::jsonb) AS orders,coalesce((SELECT jsonb_agg(row) FROM seat_rows),'[]'::jsonb) AS seats,
 coalesce((SELECT jsonb_agg(row) FROM item_rows),'[]'::jsonb) AS items,coalesce((SELECT jsonb_agg(row) FROM receipt_rows),'[]'::jsonb) AS receipts,
 coalesce((SELECT jsonb_agg(row) FROM refund_rows),'[]'::jsonb) AS refunds,coalesce((SELECT jsonb_agg(row) FROM audit_rows),'[]'::jsonb) AS audit`,[showId,keys!==null]);
 if(!x?.showExists)throw Error("BACKUP_SHOW_MISSING");
 const orderRows=rows(x.orders,13);
 for(const r of orderRows){for(const [idx,field] of [[10,"orders.customer_name"],[11,"orders.customer_phone"],[12,"orders.deposit_sender_name"]] as const){r[idx]=keys&&r[idx]?decryptPii(keys,field,r[idx]):"";}}
 const asOf=new Date(x.asOf).toISOString();
 const tabs:SnapshotTab[]=[
  {name:"예매 목록",rows:[["주문 ID","예매번호","상태","회차","금액","예매시각","입금기한","점유기한","입금접수","확정시각","예매자","전화번호","입금자"],...orderRows]},
  {name:"좌석 현황",rows:[["회차 ID","회차","좌석","좌석키","판매상태","좌석상태","점유상태","예매번호","점유기한","가격"],...rows(x.seats,10)]},
  {name:"티켓·좌석 상세",rows:[["예매번호","항목 ID","좌석","회차 ID","가격","티켓번호","티켓상태","발권시각","사용시각","무효시각"],...rows(x.items,10)]},
  {name:"입금 기록",rows:[["결제 ID","예매번호","증빙 ID","증빙 종류","상태","확인 금액","환불액","입금 또는 승인 시각","결제 승인","처리자"],...rows(x.receipts,10)]},
  {name:"환불 기록",rows:[["환불 ID","예매번호","유형","상태","금액","접수","좌석 반환","검증","완료","처리자","결제 ID"],...rows(x.refunds,11)]},
  {name:"작업 기록",rows:[["로그 ID","시각","처리자","작업","대상 종류","대상 ID","예매번호"],...rows(x.audit,7)]},
 ];
 return {asOf,tabs:[{name:"운영 현황",rows:[["항목","내용"],["백업 기준 UTC",asOf],["공연 ID",showId],["연락처 포함",keys?"격리 테스트 연락처":"미포함"],["주의","신규 판매 금지 · 은행 거래 확인 후 별도 비상 작업 기록 작성"],...tabs.map(t=>[t.name,String(t.rows.length-1)])]},...tabs]};
}
