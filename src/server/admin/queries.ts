/** Admin read models. Explicit projections only; no payment keys, tokens, raw PII or provider payloads. */
import type { SqlExecutor } from '../db/sql';
import { AppError } from '../lib/errors';
import { decryptPii } from '../lib/crypto/pii';
import type { Keyring } from '../lib/secrets';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const invalid = () => new AppError('VALIDATION_FAILED','조회 조건이 올바르지 않습니다.');
const missing = () => new AppError('NOT_FOUND','대상을 찾을 수 없습니다.');
export type ListKind = 'orders'|'payments'|'refunds'|'review-cases';
const statuses: Record<ListKind,readonly string[]> = {
  orders:['PENDING','PAYMENT_CONFIRMING','PAYMENT_UNKNOWN','REVIEW_REQUIRED','UNFULFILLED','PAID','CANCELED','EXPIRED','REFUNDED','MANUAL_CONFIRMED','REFUND_ACTIVE'],
  payments:['READY','CONFIRMING','UNKNOWN','SUCCEEDED','FAILED','CANCELED'],
  refunds:['REQUESTED','VERIFYING','COMPLETED','FAILED','WITHDRAWN'],
  'review-cases':['OPEN','IN_PROGRESS','RESOLVED'],
};
const tables: Record<ListKind,string> = {orders:'orders',payments:'payments',refunds:'refunds','review-cases':'review_cases'};
const activeSeatRefunds = `FROM refunds r WHERE r.order_id=t.id AND r.provider='MANUAL_TRANSFER'
  AND r.refund_type='SEAT' AND r.status IN ('REQUESTED','VERIFYING')`;
const manualPaidOrder = "t.payment_mode='MANUAL_TRANSFER' AND t.status='PAID'";
const orderRefundStatus = `CASE WHEN ${manualPaidOrder} THEN
  (SELECT r.status ${activeSeatRefunds} ORDER BY (r.status='REQUESTED') DESC LIMIT 1)
  END AS "activeSeatRefundStatus"`;
function orderStatusCondition(status:string):string|null {
  if(status==='MANUAL_CONFIRMED')return `${manualPaidOrder} AND NOT EXISTS (SELECT 1 ${activeSeatRefunds})`;
  if(status==='REFUND_ACTIVE')return `${manualPaidOrder} AND EXISTS (SELECT 1 ${activeSeatRefunds})`;
  return null;
}
const projections: Record<ListKind,string> = {
  orders:`t.id,t.order_number AS "orderNumber",t.show_session_id AS "sessionId",t.status,t.total_amount::text AS "totalAmount",t.currency,t.created_at AS "createdAt",t.hold_expires_at AS "holdExpiresAt",statement_timestamp() AS "serverNow",t.paid_at AS "paidAt",t.payment_mode AS "paymentMode",t.discount_kind AS "discountKind",t.deposit_due_at AS "depositDueAt",t.deposit_reported_at AS "depositReportedAt",${orderRefundStatus},ARRAY(SELECT s.seat_label FROM order_items i JOIN session_seats ss ON ss.id=i.session_seat_id JOIN seats s ON s.id=ss.seat_id WHERE i.order_id=t.id ORDER BY s.seat_label,i.id LIMIT 10) AS "seatLabels",t.customer_name,t.customer_phone`,
  payments:`t.id,t.order_id AS "orderId",t.provider,t.status,t.role,t.method_type AS "methodType",t.requested_amount::text AS "requestedAmount",t.approved_amount::text AS "approvedAmount",t.refunded_amount::text AS "refundedAmount",t.currency,t.card_company AS "cardCompany",t.easy_pay_provider AS "easyPayProvider",t.approved_at AS "approvedAt",t.created_at AS "createdAt",t.last_verified_at AS "lastVerifiedAt"`,
  refunds:`t.id,t.order_id AS "orderId",t.payment_id AS "paymentId",t.refund_type AS "refundType",t.total_amount::text AS "totalAmount",t.status,t.provider,t.verified_at AS "verifiedAt",t.completed_at AS "completedAt",t.created_at AS "createdAt"`,
  'review-cases':`t.id,t.case_type AS "caseType",t.severity,t.status,t.order_id AS "orderId",t.payment_id AS "paymentId",t.refund_id AS "refundId",t.assigned_admin_id AS "assignedAdminId",t.resolution_action AS "resolutionAction",t.resolved_at AS "resolvedAt",t.created_at AS "createdAt"`,
};
type Row = Record<string,unknown>;
export interface ListParams { limit:number; offset:number; status:string|null; orderNumber:string|null; sessionId:string|null; role:string|null; orderId:string|null; severity:string|null }
export function parseList(kind:ListKind,params:URLSearchParams):ListParams {
  const allowed=new Set(['limit','offset','status',...(kind==='orders'?['orderNumber','sessionId']:['orderId']),...(kind==='payments'?['role']:[]),...(kind==='review-cases'?['severity']:[])]);
  for(const key of params.keys()) if(!allowed.has(key)||params.getAll(key).length!==1) throw invalid();
  function integer(key:string,fallback:number,min:number,max:number):number {const raw=params.get(key);if(raw===null)return fallback;if(!/^\d{1,6}$/.test(raw))throw invalid();const n=Number(raw);if(n<min||n>max)throw invalid();return n;}
  const status=params.get('status'),orderNumber=params.get('orderNumber'),sessionId=params.get('sessionId'),role=params.get('role'),orderId=params.get('orderId'),severity=params.get('severity');
  if(status!==null&&!statuses[kind].includes(status))throw invalid();
  if(orderNumber!==null&&!/^[A-Za-z0-9_-]{1,40}$/.test(orderNumber))throw invalid();
  if(sessionId!==null&&!UUID.test(sessionId)||orderId!==null&&!UUID.test(orderId))throw invalid();
  if(role!==null&&!['PRIMARY','EXCESS'].includes(role)||severity!==null&&!['INFO','WARN','CRITICAL'].includes(severity))throw invalid();
  return {limit:integer('limit',50,1,100),offset:integer('offset',0,0,10000),status,orderNumber,sessionId,role,orderId,severity};
}
export function maskAdminPhone(value:string):string|null { const digits=value.replace(/[\s+-]/g,''); if(!/^\d{8,15}$/.test(digits))return null;return '*'.repeat(digits.length-4)+digits.slice(-4); }
export function maskAdminName(value:string):string|null {const chars=[...value.trim()];return chars.length?chars[0]+'*'.repeat(Math.max(1,chars.length-1)):null;}
function masked(keys:Keyring,field:'orders.customer_name'|'orders.customer_phone',stored:unknown):string|null {if(stored==null)return null;try{const value=decryptPii(keys,field,stored);return field==='orders.customer_name'?maskAdminName(value):maskAdminPhone(value);}catch{return null;}}
const mockContactProjection=`, EXISTS (SELECT 1 FROM identity_sessions i JOIN identity_verifications v ON v.id=i.identity_verification_id WHERE i.id=t.identity_session_id AND v.provider='MOCK') AS "mockContact"`;
function contact(keys:Keyring,field:'orders.customer_name'|'orders.customer_phone'|'orders.discount_family_member_name',stored:unknown):string|null {
 if(stored==null)return null;try{return decryptPii(keys,field,stored);}catch{return null;}
}
function publicOrder(row:Row,keys:Keyring,showMockContact=false,showManualContact=false):Row {
  const {customer_name,customer_phone,mockContact,...rest}=row;
  if((showMockContact&&mockContact===true)||(showManualContact&&row.paymentMode==="MANUAL_TRANSFER"))return {...rest,customerName:contact(keys,'orders.customer_name',customer_name),customerPhone:contact(keys,'orders.customer_phone',customer_phone),contactUnmasked:true};
  return {...rest,customerName:masked(keys,'orders.customer_name',customer_name),customerPhone:masked(keys,'orders.customer_phone',customer_phone)};
}
export async function listAdmin(tx:SqlExecutor,kind:ListKind,p:ListParams,keys:()=>Keyring,showMockContact=false,showManualContact=false) {
  const values:unknown[]=[];const where:string[]=[];
  function add(col:string,value:string|null,cast=''){if(value!==null){values.push(value);where.push(`t.${col}=$${values.length}${cast}`);}}
  const orderFilter=kind==='orders'&&p.status?orderStatusCondition(p.status):null;
  if(orderFilter)where.push(orderFilter);
  else add('status',p.status);
  add('order_number',p.orderNumber);add('show_session_id',p.sessionId,'::uuid');add('role',p.role);add('order_id',p.orderId,'::uuid');add('severity',p.severity);
  values.push(p.limit+1,p.offset);
  const rows=await tx<Row>(`SELECT ${projections[kind]}${kind==='orders'&&showMockContact?mockContactProjection:''} FROM ${tables[kind]} t ${where.length?'WHERE '+where.join(' AND '):''} ORDER BY t.created_at DESC,t.id DESC LIMIT $${values.length-1}::int OFFSET $${values.length}::int`,values);
  const page=rows.slice(0,p.limit);const items=kind==='orders'?page.map(r=>publicOrder(r,keys(),showMockContact,showManualContact)):page;
  return {items,limit:p.limit,offset:p.offset,hasMore:rows.length>p.limit};
}
export async function adminDetail(tx:SqlExecutor,kind:Exclude<ListKind,'refunds'>,id:string,keys:()=>Keyring,showMockContact=false,showManualContact=false) {
  if(!UUID.test(id))throw invalid();
  const [row]=await tx<Row>(`SELECT ${projections[kind]}${kind==='orders'&&showMockContact?mockContactProjection:''}${kind==='orders'&&showManualContact?',t.discount_family_member_name':''} FROM ${tables[kind]} t WHERE t.id=$1::uuid`,[id]);if(!row)throw missing();
  if(kind==='review-cases')return row; // arbitrary detail/resolution notes are intentionally withheld pending redaction contract
  if(kind==='payments')return {...row,logs:await tx(`SELECT id,from_status AS "fromStatus",to_status AS "toStatus",source,created_at AS "createdAt" FROM payment_status_logs WHERE payment_id=$1::uuid ORDER BY created_at,id`,[id])};
  const items=await tx(`SELECT i.id,i.session_seat_id AS "sessionSeatId",i.price::text AS price,s.seat_label AS "seatLabel",s.svg_seat_id AS "svgSeatId",h.status AS "holdStatus",h.ended_at AS "holdEndedAt",k.id AS "ticketId",k.ticket_number AS "ticketNumber",k.status AS "ticketStatus" FROM order_items i JOIN session_seats ss ON ss.id=i.session_seat_id JOIN seats s ON s.id=ss.seat_id LEFT JOIN seat_holds h ON h.order_item_id=i.id LEFT JOIN tickets k ON k.order_item_id=i.id WHERE i.order_id=$1::uuid ORDER BY i.id`,[id]);
  const payments=await tx(`SELECT ${projections.payments} FROM payments t WHERE t.order_id=$1::uuid ORDER BY t.created_at,t.id`,[id]);
  const refunds=await tx(`SELECT ${projections.refunds},ARRAY(SELECT ri.order_item_id FROM refund_items ri WHERE ri.refund_id=t.id ORDER BY ri.order_item_id) AS "orderItemIds" FROM refunds t WHERE t.order_id=$1::uuid ORDER BY t.created_at,t.id`,[id]);
  const logs=await tx(`SELECT id,from_status AS "fromStatus",to_status AS "toStatus",source,admin_id AS "adminId",created_at AS "createdAt" FROM order_status_logs WHERE order_id=$1::uuid ORDER BY created_at,id`,[id]);
  const seatMoves=await tx(`SELECT l.id,l.created_at AS "createdAt",a.name AS "adminName",l.before_data->>'status' AS "from",l.after_data->>'status' AS "to",left(l.after_data->>'reason',200) AS reason FROM admin_audit_logs l LEFT JOIN admins a ON a.id=l.admin_id WHERE l.target_type='ORDER' AND l.target_id=$1::uuid AND l.action='SEAT_MOVE' ORDER BY l.created_at DESC,l.id DESC`,[id]);
  const {discount_family_member_name,...order}=row;
  const discountFamilyMemberName = showManualContact && row.paymentMode==="MANUAL_TRANSFER" && row.discountKind==="NAZIR_FAMILY" ? contact(keys(),"orders.discount_family_member_name",discount_family_member_name) : null;
  return {...publicOrder(order,keys(),showMockContact,showManualContact),discountFamilyMemberName,items,payments,refunds,logs,seatMoves};
}
export async function adminSessionSeats(tx:SqlExecutor,id:string) {
  if(!UUID.test(id))throw invalid();
  const [session]=await tx<Row>(`SELECT id,statement_timestamp() AS "serverNow",show_id AS "showId",starts_at AS "startsAt",ends_at AS "endsAt",sales_status AS "salesStatus" FROM show_sessions WHERE id=$1::uuid`,[id]);if(!session)throw missing();
  const seats=await tx(`SELECT ss.id,ss.status,ss.reserve_release_eligible AS "reserveReleaseEligible",CASE WHEN ss.status<>'BLOCKED' THEN NULL WHEN ss.reserve_release_eligible THEN 'APPROVED_RESERVE' WHEN last_block.operator_block THEN 'OPERATOR' ELSE 'RESTRICTED' END AS "blockKind",block_audit.reason AS "blockReason",CASE WHEN last_block.operator_block THEN last_block.created_at ELSE NULL END AS "blockedAt",CASE WHEN last_block.operator_block THEN block_admin.name ELSE NULL END AS "blockedBy",ss.price::text AS price,s.svg_seat_id AS "svgSeatId",s.section_name AS "sectionName",s.row_label AS "rowLabel",s.seat_number AS "seatNumber",s.seat_label AS "seatLabel",h.status AS "holdStatus",o.hold_expires_at AS "holdExpiresAt",o.payment_mode AS "paymentMode",o.deposit_reported_at AS "depositReportedAt",COALESCE(h.order_id,oi.order_id) AS "orderId",CASE WHEN ss.status<>'AVAILABLE' THEN ss.status WHEN h.status='CONFIRMING' OR (h.status='ACTIVE' AND o.hold_expires_at>statement_timestamp()) THEN 'HELD' ELSE 'AVAILABLE' END AS "displayStatus",h.id IS NOT NULL AS "hasLiveHold" FROM session_seats ss JOIN seats s ON s.id=ss.seat_id LEFT JOIN seat_holds h ON h.session_seat_id=ss.id AND h.status IN ('ACTIVE','CONFIRMING') LEFT JOIN orders o ON o.id=h.order_id LEFT JOIN order_items oi ON oi.id=ss.sold_order_item_id LEFT JOIN LATERAL (SELECT (l.actor_type='ADMIN' AND l.admin_id IS NOT NULL AND l.from_status='AVAILABLE' AND l.to_status='BLOCKED') AS operator_block,l.created_at,l.admin_id FROM seat_status_logs l WHERE l.session_seat_id=ss.id ORDER BY l.created_at DESC,l.id DESC LIMIT 1) last_block ON ss.status='BLOCKED' LEFT JOIN admins block_admin ON last_block.admin_id=block_admin.id LEFT JOIN LATERAL (SELECT CASE WHEN jsonb_typeof(a.after_data->'reason')='string' THEN left(a.after_data->>'reason',200) ELSE NULL END AS reason FROM admin_audit_logs a WHERE a.target_type='SESSION_SEAT' AND a.target_id=ss.id AND a.action='SEAT_BLOCK' AND a.admin_id=last_block.admin_id AND a.created_at=last_block.created_at AND a.before_data->>'status'='AVAILABLE' AND a.after_data->>'status'='BLOCKED' ORDER BY a.id DESC LIMIT 1) block_audit ON last_block.operator_block WHERE ss.show_session_id=$1::uuid ORDER BY s.section_name,s.row_label,s.seat_number,ss.id`,[id]);
  const {serverNow,...info}=session;
  return {session:info,seats,serverNow};
}

/** Bounded rehearsal-only contact search. No plaintext index, no query in SQL/logs.
 * Caller MUST authorize the director in the isolated rehearsal before invoking this.
 * Do not silently return incomplete results when the scan limit is exceeded.
 */
export const MOCK_CONTACT_SCAN_MAX=5000;
export function parseMockContactSearch(value:unknown):{query:string;params:ListParams}{
 if(!value||typeof value!=='object'||Array.isArray(value))throw invalid();
 const obj=value as Record<string,unknown>;
 if(Object.keys(obj).some(k=>!['q','status','sessionId','limit','offset'].includes(k)))throw invalid();
 if(typeof obj.q!=='string'||obj.q.length>60||/[\x00-\x1f\x7f]/u.test(obj.q))throw invalid();
 const query=obj.q.trim().normalize('NFKC');if(query.length<2||query.length>60)throw invalid();
 const params=new URLSearchParams();
 for(const key of ['status','sessionId','limit','offset']){const v=obj[key];if(v===null||v===undefined)continue;if((key==='limit'||key==='offset')?typeof v!=='number'||!Number.isInteger(v):typeof v!=='string')throw invalid();params.set(key,String(v));}
 return {query,params:parseList('orders',params)};
}
export function matchesMockContact(row:Row,keys:Keyring,query:string):boolean {
 const text=query.normalize('NFKC').trim().toLowerCase();
 const name=contact(keys,'orders.customer_name',row.customer_name)?.normalize('NFKC').toLowerCase()??'';
 const order=typeof row.orderNumber==='string'?row.orderNumber.toLowerCase():'';
 const phone=contact(keys,'orders.customer_phone',row.customer_phone)?.replace(/\D/g,'')??'';
 const digits=text.replace(/[\s()+-]/g,'');
 return order.includes(text)||name.includes(text)||(/^\d{4,15}$/.test(digits)&&phone.includes(digits));
}
export async function searchMockContacts(tx:SqlExecutor,query:string,p:ListParams,keys:()=>Keyring,manual=false) {
 const values:unknown[]=[];const where=[manual?"t.payment_mode=\'MANUAL_TRANSFER\'":"EXISTS (SELECT 1 FROM identity_sessions i JOIN identity_verifications v ON v.id=i.identity_verification_id WHERE i.id=t.identity_session_id AND v.provider='MOCK')"];
 const orderFilter=p.status?orderStatusCondition(p.status):null;
 if(orderFilter)where.push(orderFilter);
 else if(p.status){values.push(p.status);where.push('t.status=$'+values.length);}
 if(p.sessionId){values.push(p.sessionId);where.push('t.show_session_id=$'+values.length+'::uuid');}
 values.push(MOCK_CONTACT_SCAN_MAX+1);
 const rows=await tx<Row>(`SELECT ${projections.orders},true AS "mockContact" FROM orders t WHERE ${where.join(' AND ')} ORDER BY t.created_at DESC,t.id DESC LIMIT $${values.length}::int`,values);
 if(rows.length>MOCK_CONTACT_SCAN_MAX)throw new AppError('INVALID_STATE_TRANSITION','검색 범위가 너무 넓습니다. 회차 또는 상태를 선택해 주세요.');
 const keyring=keys();const found=rows.filter(row=>matchesMockContact(row,keyring,query));
 const page=found.slice(p.offset,p.offset+p.limit);
 return {items:page.map(row=>publicOrder(row,keyring,!manual,manual)),limit:p.limit,offset:p.offset,hasMore:found.length>p.offset+p.limit};
}
