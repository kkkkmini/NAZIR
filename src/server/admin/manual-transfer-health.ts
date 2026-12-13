import type {SqlExecutor} from "../db/sql";
/** Read-only integrity checks, scoped to manual orders; no auto repair or review-case mutation.
 * A count of zero is not a claim that a scheduler or bank connection is healthy. */
export async function readManualHealth(tx:SqlExecutor){
 const [r]=await tx<{asOf:Date;orderMismatch:number;holdMismatch:number;ticketMismatch:number;quotaMismatch:number;dueUnreported:number;protectedReported:number;missingHistory:number;unsettledRefunds:number}>(`WITH manual AS (SELECT * FROM orders WHERE payment_mode='MANUAL_TRANSFER'),
 order_bad AS (SELECT o.id FROM manual o LEFT JOIN order_items i ON i.order_id=o.id GROUP BY o.id,o.total_amount HAVING count(i.id)<1 OR count(i.id)>10 OR coalesce(sum(i.price),0)<>o.total_amount),
 hold_bad AS (SELECT DISTINCT o.id FROM manual o JOIN seat_holds h ON h.order_id=o.id JOIN session_seats s ON s.id=h.session_seat_id
 WHERE h.status IN ('ACTIVE','CONFIRMING') AND (o.status<>'PENDING' OR s.status<>'AVAILABLE' OR s.sold_order_item_id IS NOT NULL OR (o.deposit_reported_at IS NULL AND h.status<>'ACTIVE') OR (o.deposit_reported_at IS NOT NULL AND h.status<>'CONFIRMING'))
 UNION SELECT o.id FROM manual o WHERE o.status='PENDING' AND (SELECT count(*) FROM order_items i WHERE i.order_id=o.id)<>(SELECT count(*) FROM seat_holds h WHERE h.order_id=o.id AND h.status IN ('ACTIVE','CONFIRMING'))),
 ticket_bad AS (SELECT DISTINCT o.id FROM manual o JOIN order_items i ON i.order_id=o.id LEFT JOIN tickets t ON t.order_item_id=i.id LEFT JOIN session_seats s ON s.id=i.session_seat_id
 WHERE (t.status IN ('ISSUED','USED') AND (o.status<>'PAID' OR s.status<>'SOLD' OR s.sold_order_item_id IS DISTINCT FROM i.id))
 OR (o.status='PAID' AND (t.id IS NULL OR t.status NOT IN ('ISSUED','USED','VOID')))
 OR (s.sold_order_item_id=i.id AND (t.id IS NULL OR t.status NOT IN ('ISSUED','USED')))),
 qscope AS (SELECT DISTINCT identity_subject_id,show_session_id FROM manual),
 quota_bad AS (SELECT q.identity_subject_id,q.show_session_id FROM qscope q LEFT JOIN purchase_quotas p USING(identity_subject_id,show_session_id)
 WHERE p.counted_seats IS DISTINCT FROM (SELECT count(*)::int FROM orders o JOIN seat_holds h ON h.order_id=o.id WHERE o.identity_subject_id=q.identity_subject_id AND o.show_session_id=q.show_session_id AND (h.status IN ('ACTIVE','CONFIRMING') OR (h.status='CONVERTED' AND NOT EXISTS(SELECT 1 FROM refund_items ri JOIN refunds r ON r.id=ri.refund_id WHERE ri.order_item_id=h.order_item_id AND r.refund_type='SEAT' AND (r.status='COMPLETED' OR r.customer_seats_released_at IS NOT NULL)))))),
 history_bad AS (SELECT o.id FROM manual o LEFT JOIN outbox_events e ON e.aggregate_type='ORDER' AND e.aggregate_id=o.id GROUP BY o.id HAVING count(e.id)=0 OR min(e.aggregate_version)<>1 OR count(e.id)<>max(e.aggregate_version) OR count(*) FILTER(WHERE e.aggregate_version=1 AND e.event_type='ORDER_CREATED')<>1)
 SELECT statement_timestamp() AS "asOf",(SELECT count(*)::int FROM order_bad) AS "orderMismatch",(SELECT count(*)::int FROM hold_bad) AS "holdMismatch",
 (SELECT count(*)::int FROM ticket_bad) AS "ticketMismatch",(SELECT count(*)::int FROM quota_bad) AS "quotaMismatch",(SELECT count(*)::int FROM history_bad) AS "missingHistory",
 (SELECT count(*)::int FROM manual WHERE status='PENDING' AND deposit_reported_at IS NULL AND hold_expires_at<=statement_timestamp()) AS "dueUnreported",
 (SELECT count(*)::int FROM manual WHERE status='PENDING' AND deposit_reported_at IS NOT NULL) AS "protectedReported",
 (SELECT count(*)::int FROM refunds r JOIN manual o ON o.id=r.order_id WHERE r.status IN ('REQUESTED','VERIFYING') AND r.provider='MANUAL_TRANSFER') AS "unsettledRefunds"`,[]);
 if(!r)throw Error("MANUAL_HEALTH_MISSING");
 const jobs=await tx<{job:string;startedAt:Date;finishedAt:Date|null;outcome:string|null}>(`SELECT DISTINCT ON(job_name) job_name AS job,started_at AS "startedAt",finished_at AS "finishedAt",outcome FROM internal_job_runs WHERE job_name IN ('expire-orders','deliver-outbox','check-consistency') ORDER BY job_name,started_at DESC,id DESC`,[]);
 return {...r,jobs};
}
