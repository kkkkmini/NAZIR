import type {SqlExecutor} from "../db/sql";

const REVIEW_LIMIT=50;
type ReviewRow={
 id:string;receiptId:string;reason:string;amountWon:string;receivedAt:Date;recordedAt:Date;
 allocation:"UNALLOCATED"|"THIS_ORDER"|"OTHER_ORDER";
 returnStatus:"NONE"|"VERIFYING"|"COMPLETED";returnEligible:boolean;reviewEligible:boolean;
};

/** Read historical observations, not a resolution queue. Never expose bank reference hashes
 * or another order's identity. The caller must enforce BANK_RECEIPT_READ in this transaction. */
export async function listTransferReceiptReviews(tx:SqlExecutor,orderId:string){
 const rows=await tx<ReviewRow>(`SELECT l.id,r.id AS "receiptId",l.after_data->>'reason' AS reason,r.amount::text AS "amountWon",
 r.received_at AS "receivedAt",l.created_at AS "recordedAt",
 CASE WHEN p.id IS NULL THEN 'UNALLOCATED' WHEN p.order_id=l.target_id THEN 'THIS_ORDER' ELSE 'OTHER_ORDER' END AS allocation,
 CASE WHEN EXISTS(SELECT 1 FROM admin_audit_logs v WHERE v.target_type='BANK_RECEIPT' AND v.target_id=r.id AND v.action='BANK_EXCEPTION_RETURN_VERIFIED' AND v.after_data->>'orderId'=o.id::text) THEN 'COMPLETED'
 WHEN EXISTS(SELECT 1 FROM admin_audit_logs v WHERE v.target_type='BANK_RECEIPT' AND v.target_id=r.id AND v.action='BANK_EXCEPTION_RETURN_CLAIMED' AND v.after_data->>'orderId'=o.id::text) THEN 'VERIFYING' ELSE 'NONE' END AS "returnStatus",
 (p.id IS NULL AND l.after_data->>'reason' IN ('UNDERPAID','OVERPAID','LATE','REVIEW_ONLY') AND NOT EXISTS(SELECT 1 FROM admin_audit_logs v WHERE v.target_type='ORDER' AND v.action='BANK_RECEIPT_REVIEW_REQUIRED' AND v.after_data->>'receiptId'=r.id::text AND v.target_id<>o.id)) AS "reviewEligible",
 (p.id IS NULL AND NOT EXISTS(SELECT 1 FROM payments ap WHERE ap.order_id=o.id AND ap.manual_attestation_id IS NOT NULL) AND o.status IN ('PAID','REFUNDED','EXPIRED','CANCELED','UNFULFILLED') AND NOT EXISTS(SELECT 1 FROM admin_audit_logs v WHERE v.target_type='ORDER' AND v.action='BANK_RECEIPT_REVIEW_REQUIRED' AND v.after_data->>'receiptId'=r.id::text AND v.target_id<>o.id)) AS "returnEligible"
 FROM admin_audit_logs l JOIN orders o ON o.id=l.target_id AND o.payment_mode='MANUAL_TRANSFER'
 JOIN bank_receipts r ON r.id::text=l.after_data->>'receiptId'
 LEFT JOIN payments p ON p.bank_receipt_id=r.id
 WHERE l.target_type='ORDER' AND l.target_id=$1::uuid AND l.action='BANK_RECEIPT_REVIEW_REQUIRED'
 ORDER BY l.created_at DESC,l.id DESC LIMIT $2::int`,[orderId,REVIEW_LIMIT+1]);
 return {items:rows.slice(0,REVIEW_LIMIT),hasMore:rows.length>REVIEW_LIMIT};
}
