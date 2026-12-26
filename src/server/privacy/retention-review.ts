import type { SqlExecutor } from "../db/sql";
import { RETENTION_DAYS_AFTER_FINAL_PERFORMANCE } from "../../shared/launch-policy";

/**
 * Read-only, aggregate inventory for human review. Never returns PII values or order identifiers,
 * never initiates erasure, and cannot determine external disputes/statutory record obligations.
 */
export interface ShowRetentionReview {
  showClosed: boolean;
  allSessionsClosed: boolean;
  sessionCount: number;
  lastPerformanceEnd: Date | null;
  reviewAfter: Date | null;
  elapsed: boolean;
  ordersWithContactData: number;
  ordersWithKnownOpenWork: number;
  ordersForContactReview: number;
  refundsWithDestination: number;
}

export async function reviewShowRetention(sql: SqlExecutor, showId: string): Promise<ShowRetentionReview> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(showId)) {
    throw new Error("INVALID_SHOW_ID");
  }
  const [report] = await sql<ShowRetentionReview>(`
    WITH session_summary AS (
      SELECT count(*)::int AS n,
        coalesce(bool_and(sales_status IN ('CLOSED','CANCELED') AND ends_at IS NOT NULL),false) AS all_closed,
        CASE WHEN count(*)=count(ends_at) THEN max(ends_at) ELSE NULL END AS last_end
      FROM show_sessions WHERE show_id=$1::uuid
    ), order_summary AS (
      SELECT o.id,
        (o.customer_name IS NOT NULL OR o.customer_phone IS NOT NULL OR
         o.customer_email IS NOT NULL OR o.deposit_sender_name IS NOT NULL OR o.discount_family_member_name IS NOT NULL) AS contact_present,
        (o.status NOT IN ('PAID','CANCELED','EXPIRED','REFUNDED') OR EXISTS (
          SELECT 1 FROM refunds r WHERE r.order_id=o.id AND r.status NOT IN ('COMPLETED','WITHDRAWN')
        ) OR EXISTS (
          SELECT 1 FROM review_cases c
          WHERE c.status IN ('OPEN','IN_PROGRESS') AND (
            c.order_id=o.id OR c.payment_id IN (SELECT p.id FROM payments p WHERE p.order_id=o.id)
            OR c.refund_id IN (SELECT r.id FROM refunds r WHERE r.order_id=o.id)
          )
        )) AS open_work
      FROM orders o JOIN show_sessions s ON s.id=o.show_session_id WHERE s.show_id=$1::uuid
    ), readiness AS (
      SELECT sh.status='CLOSED' AS show_closed, ss.all_closed, ss.n,ss.last_end,
        ss.last_end + make_interval(days => $2::int) AS review_after,
        (sh.status='CLOSED' AND ss.all_closed AND ss.n>0
         AND coalesce(ss.last_end + make_interval(days => $2::int)<=clock_timestamp(),false)) AS elapsed
      FROM shows sh CROSS JOIN session_summary ss WHERE sh.id=$1::uuid
    )
    SELECT show_closed AS "showClosed",all_closed AS "allSessionsClosed",n AS "sessionCount",
      last_end AS "lastPerformanceEnd",review_after AS "reviewAfter",elapsed,
      (SELECT count(*)::int FROM order_summary WHERE contact_present) AS "ordersWithContactData",
      (SELECT count(*)::int FROM order_summary WHERE contact_present AND open_work) AS "ordersWithKnownOpenWork",
      CASE WHEN elapsed THEN (SELECT count(*)::int FROM order_summary WHERE contact_present AND NOT open_work) ELSE 0 END AS "ordersForContactReview",
      (SELECT count(*)::int FROM refunds r JOIN order_summary o ON o.id=r.order_id WHERE r.refund_destination_encrypted IS NOT NULL) AS "refundsWithDestination"
    FROM readiness`, [showId, RETENTION_DAYS_AFTER_FINAL_PERFORMANCE]);
  if (!report) throw new Error("SHOW_NOT_FOUND");
  return report;
}
