import type {SqlExecutor} from "../db/sql";
/** Shared worklist definition: each count is a number of orders, not payments or tickets. */
export const WORKLIST_JOINS=` LEFT JOIN LATERAL (SELECT l.id,(l.after_data->>'amountWon')::bigint AS amount,(l.after_data->>'returnedWon')::bigint AS returned,(l.after_data->>'returnPendingWon')::bigint AS pending FROM admin_audit_logs l WHERE l.target_type='ORDER' AND l.target_id=o.id AND l.action='MANUAL_RECEIPT_AMOUNT_REVIEWED' ORDER BY (l.after_data->>'revision')::int DESC LIMIT 1) amount_review ON true
 CROSS JOIN LATERAL (SELECT count(DISTINCT l.after_data->>'receiptId')::int AS n,
 count(DISTINCT l.after_data->>'receiptId') FILTER(WHERE NOT EXISTS(SELECT 1 FROM admin_audit_logs v WHERE v.target_type='BANK_RECEIPT' AND v.action='BANK_EXCEPTION_RETURN_VERIFIED' AND v.target_id::text=l.after_data->>'receiptId' AND v.after_data->>'orderId'=o.id::text)
 AND NOT EXISTS(SELECT 1 FROM payments p WHERE p.order_id=o.id AND p.bank_receipt_id::text=l.after_data->>'receiptId'))::int AS unresolved
 FROM admin_audit_logs l WHERE l.target_type='ORDER' AND l.target_id=o.id AND l.action='BANK_RECEIPT_REVIEW_REQUIRED') reviews
 CROSS JOIN LATERAL (SELECT count(*) FILTER(WHERE r.status IN ('REQUESTED','VERIFYING'))::int AS n,
 count(*) FILTER(WHERE r.status='REQUESTED')::int AS requested,count(*) FILTER(WHERE r.status='VERIFYING')::int AS verifying,
 coalesce(sum(r.total_amount) FILTER(WHERE r.status IN ('REQUESTED','VERIFYING')),0)::text AS amount,
 max(r.completed_at) FILTER(WHERE r.status='COMPLETED') AS last_completed
 FROM refunds r WHERE r.order_id=o.id AND r.provider='MANUAL_TRANSFER') refunds
 CROSS JOIN LATERAL (SELECT count(*)::int AS n FROM admin_audit_logs l WHERE l.target_type='ORDER' AND l.target_id=o.id AND l.action='MANUAL_TRANSFER_REQUEST_RECEIVED') requests
 CROSS JOIN LATERAL (SELECT greatest(o.paid_at,CASE WHEN o.status IN ('CANCELED','EXPIRED') THEN o.closed_at END,refunds.last_completed,
 (SELECT max(v.created_at) FROM admin_audit_logs v WHERE v.target_type='BANK_RECEIPT' AND v.action='BANK_EXCEPTION_RETURN_VERIFIED' AND v.after_data->>'orderId'=o.id::text)) AS at) completed`;
export const AMOUNT_REVIEW_UNRESOLVED="amount_review.id IS NOT NULL AND (o.status='PENDING' OR amount_review.pending>0 OR amount_review.amount-amount_review.returned>CASE WHEN o.paid_at IS NOT NULL THEN o.total_amount ELSE 0 END)";
export const WORKLIST_FILTERS={
 pending:"o.status='PENDING'",
 reported:"o.status='PENDING' AND o.deposit_reported_at IS NOT NULL AND reviews.unresolved=0 AND amount_review.id IS NULL",
 due:"o.status='PENDING' AND o.deposit_reported_at IS NULL AND o.hold_expires_at<=statement_timestamp()",
 exceptions:"reviews.n>0 OR amount_review.id IS NOT NULL",
 unresolved:"reviews.unresolved>0 OR ("+AMOUNT_REVIEW_UNRESOLVED+")",
 refunds:"refunds.n>0",
 requests:"requests.n>0",
 completed:"completed.at >= ((statement_timestamp() AT TIME ZONE 'Asia/Seoul')::date::timestamp AT TIME ZONE 'Asia/Seoul')"
} as const;
// A view selector must guard the entire predicate, including every OR branch.
export const WORKLIST_VIEW_FILTER=Object.entries(WORKLIST_FILTERS)
 .map(([view,filter])=>`($4::text='${view}' AND (${filter}))`).join(" OR ");
export async function readManualWorkCounts(tx:SqlExecutor){
 const [row]=await tx<{reported:number;due:number;unresolved:number;refunds:number;pending:number;requests:number;completed:number}>(`SELECT ${(["reported","due","unresolved","refunds","pending","requests","completed"] as const).map(k=>`count(*) FILTER(WHERE ${WORKLIST_FILTERS[k]})::int AS ${k}`).join(",")}
 FROM orders o ${WORKLIST_JOINS} WHERE o.payment_mode='MANUAL_TRANSFER'`,[]);
 return row;
}
