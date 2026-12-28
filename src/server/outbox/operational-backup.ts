import type {SqlExecutor} from "../db/sql";
import {decryptPii,type PiiField} from "../lib/crypto/pii";
import type {Keyring} from "../lib/secrets";
import {discountLabel, REGULAR_PRICE, type DiscountKind} from "../../shared/launch-discounts";

export type Cell=string|number;
export type BackupTab={name:string;rows:Cell[][]};
export const BACKUP_TABS=["예매 명단","입금 현황","환불 현황","좌석 현황","동기화 상태"] as const;
type OrderRow={number:string;name:string|null;phone:string|null;sender:string|null;starts:string;status:string;total:string;approved:string;refunded:string;created:string;reported:string|null;paid:string|null;original:string;active:string;count:number;discountKind:DiscountKind|null;familyMemberName:string|null;originalCount:number};
type RefundRow={number:string;refundId:string;starts:string;seats:string;amount:string;status:string;created:string;completed:string|null};
type SeatRow={starts:string;seat:string;status:string;number:string|null};
const nullable=(v:string|null)=>v??"";
function pii(ring:Keyring,field:PiiField,v:string|null){return v===null?"":decryptPii(ring,field,v);}
export async function readOperationalBackup(sql:SqlExecutor,ring:Keyring):Promise<BackupTab[]>{
 const [clock]=await sql<{at:string}>("SELECT transaction_timestamp()::text AS at",[]);
 if(!clock)throw Error("BACKUP_CLOCK_MISSING");
 const orders=await sql<OrderRow>(`SELECT o.order_number AS number,o.customer_name AS name,o.customer_phone AS phone,o.deposit_sender_name AS sender,o.discount_kind AS "discountKind",o.discount_family_member_name AS "familyMemberName",
 s.starts_at::text AS starts,o.status,o.total_amount::text AS total,o.created_at::text AS created,o.deposit_reported_at::text AS reported,o.paid_at::text AS paid,
 coalesce(p.approved,0)::text AS approved,coalesce(p.refunded,0)::text AS refunded,
 coalesce(i.original,'') AS original,coalesce(i.active,'') AS active,coalesce(i.n,0)::int AS count,coalesce(i.original_count,0)::int AS "originalCount"
 FROM orders o JOIN show_sessions s ON s.id=o.show_session_id
 LEFT JOIN LATERAL (SELECT sum(approved_amount) AS approved,sum(refunded_amount) AS refunded FROM payments WHERE order_id=o.id AND status='SUCCEEDED') p ON true
 LEFT JOIN LATERAL (SELECT string_agg(coalesce(oi.original_seat_label,se.seat_label,se.svg_seat_id),', ' ORDER BY coalesce(oi.original_seat_label,se.svg_seat_id)) AS original,
 string_agg(coalesce(se.seat_label,se.svg_seat_id),', ' ORDER BY se.svg_seat_id) FILTER(WHERE ss.sold_order_item_id=oi.id OR h.status IN ('ACTIVE','CONFIRMING')) AS active,
 count(*) FILTER(WHERE ss.sold_order_item_id=oi.id OR h.status IN ('ACTIVE','CONFIRMING')) AS n,count(*) AS original_count
 FROM order_items oi JOIN session_seats ss ON ss.id=oi.session_seat_id JOIN seats se ON se.id=ss.seat_id LEFT JOIN seat_holds h ON h.order_item_id=oi.id WHERE oi.order_id=o.id) i ON true
 WHERE o.payment_mode='MANUAL_TRANSFER' ORDER BY o.order_number LIMIT 20001`,[]);
 const refunds=await sql<RefundRow>(`SELECT o.order_number AS number,r.id::text AS "refundId",s.starts_at::text AS starts,r.total_amount::text AS amount,r.status,r.created_at::text AS created,r.completed_at::text AS completed,
 coalesce((SELECT string_agg(coalesce(se.seat_label,se.svg_seat_id),', ' ORDER BY se.svg_seat_id) FROM refund_items ri JOIN order_items oi ON oi.id=ri.order_item_id JOIN session_seats ss ON ss.id=oi.session_seat_id JOIN seats se ON se.id=ss.seat_id WHERE ri.refund_id=r.id),'') AS seats
 FROM refunds r JOIN orders o ON o.id=r.order_id JOIN show_sessions s ON s.id=o.show_session_id WHERE o.payment_mode='MANUAL_TRANSFER' ORDER BY r.created_at,r.id LIMIT 20001`,[]);
 const seats=await sql<SeatRow>(`SELECT s.starts_at::text AS starts,coalesce(se.seat_label,se.svg_seat_id) AS seat,
 CASE WHEN ss.status='AVAILABLE' AND h.id IS NOT NULL THEN 'HELD' ELSE ss.status END AS status,coalesce(so.order_number,ho.order_number) AS number
 FROM session_seats ss JOIN show_sessions s ON s.id=ss.show_session_id JOIN seats se ON se.id=ss.seat_id
 LEFT JOIN order_items oi ON oi.id=ss.sold_order_item_id LEFT JOIN orders so ON so.id=oi.order_id
 LEFT JOIN seat_holds h ON h.session_seat_id=ss.id AND h.status IN ('ACTIVE','CONFIRMING') LEFT JOIN orders ho ON ho.id=h.order_id
 ORDER BY s.starts_at,se.svg_seat_id LIMIT 20001`,[]);
 if([orders,refunds,seats].some(x=>x.length>20000))throw Error("BACKUP_CAPACITY_EXCEEDED");
 const local=(v:string|null)=>v?new Date(v).toLocaleString("sv-SE",{timeZone:"Asia/Seoul"}):"";
 return [
 {name:"예매 명단",rows:[["예매번호","예매자","전화번호","공연(KST)","원래 좌석","현재 보유 좌석","현재 매수","상태","주문금액(원)","예매시각(KST)","적용 할인","할인금액(원)","나지르 관계자"],...orders.map(o=>[o.number,pii(ring,"orders.customer_name",o.name),pii(ring,"orders.customer_phone",o.phone),local(o.starts),o.original,o.active,o.count,o.status,o.total,local(o.created),discountLabel(o.discountKind),o.discountKind&&o.discountKind!=="NONE"?o.originalCount*REGULAR_PRICE-Number(o.total):0,pii(ring,"orders.discount_family_member_name",o.familyMemberName)])]},
 {name:"입금 현황",rows:[["예매번호","입금자","주문금액(원)","승인금액(원)","환불금액(원)","주문 상태","입금 신고(KST)","승인(KST)"],...orders.map(o=>[o.number,pii(ring,"orders.deposit_sender_name",o.sender),o.total,o.approved,o.refunded,o.status,local(o.reported),local(o.paid)])]},
 {name:"환불 현황",rows:[["예매번호","환불 ID","공연(KST)","환불 좌석","금액(원)","상태","신청(KST)","완료(KST)"],...refunds.map(r=>[r.number,r.refundId,local(r.starts),r.seats,r.amount,r.status,local(r.created),local(r.completed)])]},
 {name:"좌석 현황",rows:[["공연(KST)","좌석","상태","현재 예매번호"],...seats.map(s=>[local(s.starts),s.seat,s.status,nullable(s.number)])]},
 {name:"동기화 상태",rows:[["항목","값"],["DB 스냅샷 시각(KST)",local(clock.at)],["예매 건수",orders.length],["환불 건수",refunds.length],["좌석 수",seats.length],["주의","비상 운영 탭만 수기 수정. 자동 탭은 마지막 성공 스냅샷이며 최신 여부는 시각 확인."]]}
 ];
}

export type Grid={sheetId:number;title:string;gridProperties?:{rowCount:number;columnCount:number}};
/** One atomic batch replaces only managed tabs, clearing obsolete values; never touches manual notes. */
export function backupRequests(tabs:BackupTab[],grids:Grid[]){
 if(tabs.length!==BACKUP_TABS.length||BACKUP_TABS.some(n=>tabs.filter(t=>t.name===n).length!==1))throw Error("BACKUP_TABS_INVALID");
 return tabs.map(t=>{
 const g=grids.find(g=>g.title===t.name),width=t.rows[0]?.length??0,height=t.rows.length;
 if(!g?.gridProperties||!width||!height||height>g.gridProperties.rowCount||width>g.gridProperties.columnCount||t.rows.some(r=>r.length!==width))throw Error("BACKUP_GRID_INVALID");
 return {updateCells:{range:{sheetId:g.sheetId,startRowIndex:0,endRowIndex:g.gridProperties.rowCount,startColumnIndex:0,endColumnIndex:width},rows:t.rows.map(r=>({values:r.map(v=>({userEnteredValue:typeof v==="number"?{numberValue:v}:{stringValue:v}}))})),fields:"userEnteredValue"}};
 });
}
