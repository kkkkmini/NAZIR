import type { SqlExecutor } from "../db/sql";

export interface ConsistencySummary {
  quotaMismatches: number;
  seatMismatches: number;
  orderMismatches: number;
  mockRecords: number;
  openedCases: number;
}
type Row = {quota_mismatches:number;seat_mismatches:number;order_mismatches:number;mock_records:number;opened_cases:number};
/** One statement snapshot, no domain writes. Only existing, semantically matching
 * review types are persisted. Other findings are counted until case types are approved.
 * Production must be explicitly selected by the eventual trusted runtime entrypoint. */
export async function inspectConsistency(sql:SqlExecutor, environment:"production"|"preview"|"local"|"test"):Promise<ConsistencySummary> {
  if(!["production","preview","local","test"].includes(environment)) throw new Error("INVALID_CONSISTENCY_ENV");
  const [r]=await sql<Row>(`WITH quota_counts AS (
    SELECT q.identity_subject_id,q.show_session_id,q.counted_seats,
      (SELECT count(*)::int FROM orders o JOIN seat_holds h ON h.order_id=o.id
        WHERE o.identity_subject_id=q.identity_subject_id AND o.show_session_id=q.show_session_id
          AND (h.status IN ('ACTIVE','CONFIRMING') OR (h.status='CONVERTED' AND NOT EXISTS (
            SELECT 1 FROM refund_items ri JOIN refunds rf ON rf.id=ri.refund_id
            WHERE ri.order_item_id=h.order_item_id AND rf.refund_type='SEAT'
              AND (rf.status='COMPLETED' OR rf.customer_seats_released_at IS NOT NULL)
          )))) AS derived
    FROM purchase_quotas q
  ), quota_bad AS (
    SELECT * FROM quota_counts WHERE counted_seats<>derived
  ), seat_bad AS (
    SELECT DISTINCT s.id FROM session_seats s
    WHERE (s.status='SOLD' AND NOT EXISTS (
      SELECT 1 FROM tickets t WHERE t.session_seat_id=s.id AND t.order_item_id=s.sold_order_item_id AND t.status IN ('ISSUED','USED')
    )) OR EXISTS (
      SELECT 1 FROM tickets t WHERE t.session_seat_id=s.id AND t.status IN ('ISSUED','USED')
        AND (s.status<>'SOLD' OR s.sold_order_item_id IS DISTINCT FROM t.order_item_id)
    )
  ), terminal_hold AS (
    SELECT DISTINCT o.id FROM orders o JOIN seat_holds h ON h.order_id=o.id
    WHERE o.status IN ('CANCELED','EXPIRED','UNFULFILLED','REFUNDED') AND h.status IN ('ACTIVE','CONFIRMING')
  ), order_bad AS (
    SELECT o.id FROM orders o JOIN purchase_quotas q ON q.identity_subject_id=o.identity_subject_id AND q.show_session_id=o.show_session_id
    LEFT JOIN order_items i ON i.order_id=o.id
    GROUP BY o.id,o.total_amount
    HAVING count(i.id)<1 OR count(i.id)>10 OR coalesce(sum(i.price),0)<>o.total_amount
  ), findings AS (
    SELECT 'QUOTA_MISMATCH'::text AS case_type,'quota:'||identity_subject_id::text||':'||show_session_id::text AS dedupe_key,
      NULL::uuid AS order_id,jsonb_build_object('counted',counted_seats,'derived',derived) AS detail FROM quota_bad
    UNION ALL
    SELECT 'SEAT_OWNERSHIP_MISMATCH','seat:'||id::text,NULL::uuid,jsonb_build_object('seatId',id::text) FROM seat_bad
    UNION ALL
    SELECT 'SEAT_OWNERSHIP_MISMATCH','terminal-hold:'||id::text,id,jsonb_build_object('reason','TERMINAL_LIVE_HOLD') FROM terminal_hold
  ), opened AS (
    INSERT INTO review_cases(case_type,severity,status,order_id,dedupe_key,detail)
    SELECT case_type,'CRITICAL','OPEN',order_id,dedupe_key,detail FROM findings
    ORDER BY case_type,dedupe_key
    ON CONFLICT (case_type,dedupe_key) WHERE status <> 'RESOLVED' DO NOTHING RETURNING id
  )
  SELECT (SELECT count(*)::int FROM quota_bad) AS quota_mismatches,
    ((SELECT count(*)::int FROM seat_bad)+(SELECT count(*)::int FROM terminal_hold)) AS seat_mismatches,
    (SELECT count(*)::int FROM order_bad) AS order_mismatches,
    CASE WHEN $1::boolean THEN (SELECT count(*)::int FROM payments WHERE provider='MOCK')+
      (SELECT count(*)::int FROM identity_verifications WHERE provider='MOCK') ELSE 0 END AS mock_records,
    (SELECT count(*)::int FROM opened) AS opened_cases`,[environment==="production"]);
  if(!r) throw new Error("CONSISTENCY_RESULT_MISSING");
  return {quotaMismatches:r.quota_mismatches,seatMismatches:r.seat_mismatches,orderMismatches:r.order_mismatches,mockRecords:r.mock_records,openedCases:r.opened_cases};
}
