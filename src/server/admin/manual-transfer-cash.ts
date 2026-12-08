import type {SqlExecutor} from "../db/sql";
import {AppError} from "../lib/errors";

/** One row per bank receipt, not one row per review. No plaintext contact or transaction reference.
 * Never infer a bank balance: recorded cash only, and no claim about unidentified bank transactions. */
const FACTS=`WITH observations AS (
 SELECT id,account_alias,amount,received_at,created_at,'BANK_RECORD'::text AS evidence_kind,NULL::uuid AS attested_order_id FROM bank_receipts
 UNION ALL SELECT id,account_alias,amount,NULL::timestamptz,approved_at,'OPERATOR_ATTESTATION',order_id FROM manual_payment_attestations
 ), facts AS (
 SELECT b.id,b.amount,b.received_at,b.created_at,b.evidence_kind,b.attested_order_id,p.id AS payment_id,p.order_id AS paid_order_id,
 p.approved_amount,p.refunded_amount,links.n AS associations,links.order_id AS reviewed_order_id,
 ret.n AS return_count,ret.verified_amount,ret.sent_at,ret.bound_order,claim.n AS claim_count,
 refunds.completed,refunds.in_progress,refunds.verified,
 CASE WHEN p.id IS NOT NULL THEN p.order_id WHEN links.n=1 THEN links.order_id END AS order_id
 FROM observations b
 LEFT JOIN payments p ON ((b.evidence_kind='BANK_RECORD' AND p.bank_receipt_id=b.id) OR (b.evidence_kind='OPERATOR_ATTESTATION' AND p.manual_attestation_id=b.id)) AND p.provider='MANUAL_TRANSFER' AND p.status='SUCCEEDED'
 CROSS JOIN LATERAL (SELECT count(DISTINCT l.target_id)::int AS n,min(l.target_id::text)::uuid AS order_id
 FROM admin_audit_logs l WHERE l.target_type='ORDER' AND l.action='BANK_RECEIPT_REVIEW_REQUIRED' AND l.after_data->>'receiptId'=b.id::text) links
 CROSS JOIN LATERAL (SELECT count(*)::int AS n,max(l.after_data->>'amountWon') AS verified_amount,max(l.after_data->>'sentAt') AS sent_at,max(l.after_data->>'orderId') AS bound_order
 FROM admin_audit_logs l WHERE l.target_type='BANK_RECEIPT' AND l.target_id=b.id AND l.action='BANK_EXCEPTION_RETURN_VERIFIED') ret
 CROSS JOIN LATERAL (SELECT count(*)::int AS n FROM admin_audit_logs l WHERE l.target_type='BANK_RECEIPT' AND l.target_id=b.id AND l.action='BANK_EXCEPTION_RETURN_CLAIMED') claim
 CROSS JOIN LATERAL (SELECT coalesce(sum(r.total_amount) FILTER(WHERE r.status='COMPLETED'),0) AS completed,
 coalesce(sum(r.total_amount) FILTER(WHERE r.status IN ('REQUESTED','VERIFYING')),0) AS in_progress,
 coalesce(sum(r.total_amount) FILTER(WHERE r.status='COMPLETED' AND EXISTS(SELECT 1 FROM admin_audit_logs a WHERE a.target_type='REFUND' AND a.target_id=r.id AND a.action='MANUAL_REFUND_OUTGOING_VERIFIED' AND a.after_data->>'amountWon'=r.total_amount::text AND a.after_data->>'paymentId'=p.id::text)),0) AS verified
 FROM refunds r WHERE r.payment_id=p.id AND r.provider='MANUAL_TRANSFER') refunds
 WHERE b.account_alias=$1
 ), checked AS (
 SELECT f.*,
 (f.evidence_kind='OPERATOR_ATTESTATION' AND (f.payment_id IS NULL OR f.attested_order_id IS DISTINCT FROM f.paid_order_id)) OR (f.payment_id IS NOT NULL AND (f.approved_amount IS DISTINCT FROM f.amount OR f.refunded_amount IS DISTINCT FROM f.completed OR f.completed<>f.verified OR f.return_count>0 OR f.claim_count>0))
 OR (f.payment_id IS NULL AND f.return_count>0 AND (f.return_count<>1 OR f.claim_count<>1 OR f.verified_amount IS DISTINCT FROM f.amount::text OR f.bound_order IS DISTINCT FROM f.reviewed_order_id::text OR f.associations<>1)) AS inconsistent,
 CASE WHEN f.payment_id IS NULL AND f.return_count=1 AND f.claim_count=1 AND f.verified_amount=f.amount::text AND f.bound_order=f.reviewed_order_id::text AND f.associations=1 THEN f.amount ELSE 0 END AS exception_returned
 FROM facts f
 )`;
export interface ManualCashRow {receiptId:string;orderId:string|null;orderNumber:string|null;orderStatus:string|null;receivedAt:Date|null;recordedAt:Date;evidenceKind:"BANK_RECORD"|"OPERATOR_ATTESTATION";receivedWon:string;allocatedWon:string;ticketRefundedWon:string;refundInProgressWon:string;exceptionReturnedWon:string;remainingWon:string;state:string;associationCount:number;inconsistent:boolean}
export async function readManualCashReport(tx:SqlExecutor,alias:string,limit=50,offset=0){
 if(!/^[A-Za-z0-9_-]{1,40}$/.test(alias)||!Number.isInteger(limit)||limit<1||limit>5000||!Number.isInteger(offset)||offset<0||offset>10000)throw new AppError("VALIDATION_FAILED","정산 조회 조건을 확인해 주세요.");
 // Single statement snapshot for counts and page; same receipt is never multiplied by audit rows.
 const [report]=await tx<{asOf:Date;totals:{receiptCount:number;receivedWon:string;attestedCount:number;attestedWon:string;attestedNetWon:string;attestedRefundedWon:string;allocatedWon:string;ticketRefundedWon:string;refundInProgressWon:string;exceptionReturnedWon:string;recordedNetWon:string;unallocatedOutstandingWon:string;unassignedCount:number;ambiguousCount:number;inconsistentCount:number};items:ManualCashRow[]}>(`${FACTS},
 totals AS (SELECT count(*) FILTER(WHERE evidence_kind='BANK_RECORD')::int AS "receiptCount",coalesce(sum(amount) FILTER(WHERE evidence_kind='BANK_RECORD'),0)::text AS "receivedWon",
 count(*) FILTER(WHERE evidence_kind='OPERATOR_ATTESTATION')::int AS "attestedCount",coalesce(sum(amount) FILTER(WHERE evidence_kind='OPERATOR_ATTESTATION'),0)::text AS "attestedWon",coalesce(sum(amount-verified) FILTER(WHERE evidence_kind='OPERATOR_ATTESTATION'),0)::text AS "attestedNetWon",coalesce(sum(verified) FILTER(WHERE evidence_kind='OPERATOR_ATTESTATION'),0)::text AS "attestedRefundedWon",
 coalesce(sum(amount) FILTER(WHERE payment_id IS NOT NULL AND evidence_kind='BANK_RECORD'),0)::text AS "allocatedWon",
 coalesce(sum(verified) FILTER(WHERE evidence_kind='BANK_RECORD'),0)::text AS "ticketRefundedWon",coalesce(sum(in_progress),0)::text AS "refundInProgressWon",
 coalesce(sum(exception_returned),0)::text AS "exceptionReturnedWon",
 coalesce(sum(amount-verified-exception_returned) FILTER(WHERE evidence_kind='BANK_RECORD'),0)::text AS "recordedNetWon",
 coalesce(sum(amount-exception_returned) FILTER(WHERE payment_id IS NULL),0)::text AS "unallocatedOutstandingWon",
 count(*) FILTER(WHERE payment_id IS NULL AND associations=0)::int AS "unassignedCount",
 count(*) FILTER(WHERE payment_id IS NULL AND associations>1)::int AS "ambiguousCount",
 count(*) FILTER(WHERE inconsistent)::int AS "inconsistentCount" FROM checked),
 page AS (SELECT f.id AS "receiptId",o.id AS "orderId",o.order_number AS "orderNumber",o.status AS "orderStatus",f.received_at AS "receivedAt",f.created_at AS "recordedAt",f.evidence_kind AS "evidenceKind",
 f.amount::text AS "receivedWon",CASE WHEN f.payment_id IS NOT NULL THEN f.amount::text ELSE '0' END AS "allocatedWon",
 f.verified::text AS "ticketRefundedWon",f.in_progress::text AS "refundInProgressWon",f.exception_returned::text AS "exceptionReturnedWon",
 (f.amount-f.verified-f.exception_returned)::text AS "remainingWon",f.associations AS "associationCount",f.inconsistent,
 CASE WHEN f.inconsistent THEN 'INCONSISTENT' WHEN f.evidence_kind='OPERATOR_ATTESTATION' THEN 'ATTESTED' WHEN f.payment_id IS NOT NULL THEN 'ALLOCATED' WHEN f.associations>1 THEN 'AMBIGUOUS' WHEN f.associations=0 THEN 'UNASSIGNED' WHEN f.exception_returned>0 THEN 'RETURNED' WHEN f.claim_count>0 THEN 'RETURN_VERIFYING' ELSE 'UNALLOCATED' END AS state
 FROM checked f LEFT JOIN orders o ON o.id=f.order_id ORDER BY coalesce(f.received_at,f.created_at) DESC,f.id DESC LIMIT $2::int OFFSET $3::int)
 SELECT statement_timestamp() AS "asOf",to_jsonb(totals) AS totals,coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY coalesce("receivedAt","recordedAt") DESC,"receiptId" DESC) FROM page),'[]'::jsonb) AS items FROM totals`,[alias,limit+1,offset]);
 if(!report)throw new Error("MANUAL_CASH_REPORT_MISSING");
 return {...report,items:report.items.slice(0,limit),hasMore:report.items.length>limit,limit,offset};
}
export async function readManualMirrorStatus(tx:SqlExecutor){
 const [r]=await tx<{pending:number;processing:number;sent:number;retry:number;dead:number;superseded:number;other:number}>(`SELECT count(*) FILTER(WHERE e.status='PENDING')::int AS pending,
 count(*) FILTER(WHERE e.status='PROCESSING')::int AS processing,count(*) FILTER(WHERE e.status='SENT')::int AS sent,
 count(*) FILTER(WHERE e.status='RETRY')::int AS retry,count(*) FILTER(WHERE e.status='DEAD')::int AS dead,
 count(*) FILTER(WHERE e.status='SUPERSEDED')::int AS superseded,count(*) FILTER(WHERE e.status NOT IN ('PENDING','PROCESSING','SENT','RETRY','DEAD','SUPERSEDED'))::int AS other
 FROM outbox_events e JOIN orders o ON e.aggregate_type='ORDER' AND e.aggregate_id=o.id WHERE o.payment_mode='MANUAL_TRANSFER'`,[]);
 return r;
}
/** All values are text in CSV. Protect spreadsheet interpretation of cells even if future fields widen. */
export function manualCashCsv(rows:readonly ManualCashRow[]):string{
 const keys=["receiptId","orderNumber","orderStatus","evidenceKind","receivedAt","recordedAt","receivedWon","allocatedWon","ticketRefundedWon","refundInProgressWon","exceptionReturnedWon","remainingWon","state","associationCount","inconsistent"] as const;
 const cell=(v:unknown)=>{const raw=v==null?"":v instanceof Date?v.toISOString():String(v);return '"'+(/^[\s]*[=+@-]/.test(raw)?"'"+raw:raw).replaceAll('"','""')+'"';};
 return "\uFEFF"+[keys.join(","),...rows.map(r=>keys.map(k=>cell(r[k])).join(","))].join("\r\n")+"\r\n";
}
