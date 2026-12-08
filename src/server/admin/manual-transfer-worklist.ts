import type {SqlExecutor} from "../db/sql";
/** Shared worklist definition: each count is a number of orders, not payments or tickets. */
export const WORKLIST_JOINS=` CROSS JOIN LATERAL (SELECT count(DISTINCT l.after_data->>'receiptId')::int AS n,
 count(DISTINCT l.after_data->>'receiptId') FILTER(WHERE NOT EXISTS(SELECT 1 FROM admin_audit_logs v WHERE v.target_type='BANK_RECEIPT' AND v.action='BANK_EXCEPTION_RETURN_VERIFIED' AND v.target_id::text=l.after_data->>'receiptId' AND v.after_data->>'orderId'=o.id::text)
 AND NOT EXISTS(SELECT 1 FROM payments p WHERE p.order_id=o.id AND p.bank_receipt_id::text=l.after_data->>'receiptId'))::int AS unresolved
 FROM admin_audit_logs l WHERE l.target_type='ORDER' AND l.target_id=o.id AND l.action='BANK_RECEIPT_REVIEW_REQUIRED') reviews
 CROSS JOIN LATERAL (SELECT count(*)::int AS n FROM refunds r WHERE r.order_id=o.id AND r.provider='MANUAL_TRANSFER' AND r.status IN ('REQUESTED','VERIFYING')) refunds
 CROSS JOIN LATERAL (SELECT count(*)::int AS n FROM admin_audit_logs l WHERE l.target_type='ORDER' AND l.target_id=o.id AND l.action='MANUAL_TRANSFER_REQUEST_RECEIVED') requests`;
export const WORKLIST_FILTERS={
 pending:"o.status='PENDING'",
 reported:"o.status='PENDING' AND o.deposit_reported_at IS NOT NULL",
 due:"o.status='PENDING' AND o.deposit_reported_at IS NULL AND o.hold_expires_at<=statement_timestamp()",
 exceptions:"reviews.n>0",
 unresolved:"reviews.unresolved>0",
 refunds:"refunds.n>0",
 requests:"requests.n>0"
} as const;
export async function readManualWorkCounts(tx:SqlExecutor){
 const [row]=await tx<{reported:number;due:number;unresolved:number;refunds:number;pending:number;requests:number}>(`SELECT ${(["reported","due","unresolved","refunds","pending","requests"] as const).map(k=>`count(*) FILTER(WHERE ${WORKLIST_FILTERS[k]})::int AS ${k}`).join(",")}
 FROM orders o ${WORKLIST_JOINS} WHERE o.payment_mode='MANUAL_TRANSFER'`,[]);
 return row;
}
