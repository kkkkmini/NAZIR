import type { SqlExecutor } from "../db/sql";

export async function readTicketSales(tx: SqlExecutor) {
  const trend = await tx<{ date: string; tickets: number; salesDelta: string; cumulative: string }>(`
    WITH bounds AS (
      SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Seoul')::date AS today
    ), daily AS (
      SELECT (event.at AT TIME ZONE 'Asia/Seoul')::date AS day,
             sum(event.tickets) AS tickets, sum(event.amount) AS amount
      FROM (
        SELECT e.at,e.tickets,e.amount FROM tickets t JOIN order_items item ON item.id=t.order_item_id
        CROSS JOIN LATERAL (VALUES (t.issued_at,1,item.price),(t.voided_at,0,-item.price)) AS e(at,tickets,amount)
        UNION ALL SELECT field_created_at,1,field_amount FROM session_seats WHERE field_kind='WALK_IN'
      ) event WHERE event.at <= CURRENT_TIMESTAMP
      GROUP BY 1
    ), baseline AS (
      SELECT coalesce(sum(amount), 0) AS amount
      FROM daily CROSS JOIN bounds
      WHERE day < today - 13
    )
    SELECT (today - days.ago)::text AS date,
           coalesce(daily.tickets, 0)::int AS tickets,
           coalesce(daily.amount, 0)::text AS "salesDelta",
           (baseline.amount + sum(coalesce(daily.amount, 0)) OVER (ORDER BY days.ago DESC))::text AS cumulative
    FROM bounds CROSS JOIN baseline CROSS JOIN generate_series(0, 13) AS days(ago)
    LEFT JOIN daily ON daily.day = today - days.ago
    ORDER BY days.ago DESC
  `, []);
  const today = trend[trend.length - 1];
  return { trend, ticketSales: today.cumulative, todaySales: today.salesDelta };
}
