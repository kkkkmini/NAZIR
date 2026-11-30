import { ACTIVE_ORDER_STATUS } from "../db/constants";
import { PUBLIC_SHOW_STATUSES } from "../catalog/public-catalog";
import { AppError, retryAfterHeader, toErrorResponse } from "../lib/errors";
import { normalizeOrderId, readCredentials, type ReadCredentials } from "./order-read-access";
import { lockBookingSession } from "./session-lock";
import { runBookingTx, type BookingTxDeps } from "./tx";

/** Single committed snapshot, not a reservation. Never create a quota on read. */
export function getMyQuota(deps: BookingTxDeps, c: ReadCredentials, rawSessionId: string) {
  const id = normalizeOrderId(rawSessionId);
  return runBookingTx(deps, {
    name: "booking.read.quota",
    fn: async tx => {
      if (!c.identityHash) throw new AppError("IDENTITY_SESSION_REQUIRED", "본인인증이 필요합니다.");
      const s = await lockBookingSession(tx, c.identityHash, c.bindingHash);
      if (s.purpose !== "BOOKING") throw new AppError("SESSION_PURPOSE_MISMATCH", "예매용 본인인증이 필요합니다.");
      const [row] = await tx<{ seat_limit: number; counted_seats: number; active_order_id: string | null }>(
        `SELECT COALESCE(q.seat_limit, ss.max_seats_per_identity) AS seat_limit,
                COALESCE(q.counted_seats, 0) AS counted_seats,
                (SELECT o.id FROM orders o WHERE o.identity_subject_id = $1::uuid
                  AND o.show_session_id = ss.id AND o.status = ANY($3::text[]) LIMIT 1) AS active_order_id
           FROM show_sessions ss JOIN shows sh ON sh.id = ss.show_id
           LEFT JOIN purchase_quotas q ON q.show_session_id = ss.id AND q.identity_subject_id = $1::uuid
          WHERE ss.id = $2::uuid AND sh.status = ANY($4::text[])`,
        [s.identity_subject_id, id, [...ACTIVE_ORDER_STATUS], [...PUBLIC_SHOW_STATUSES]],
      );
      if (!row) throw new AppError("NOT_FOUND", "공연 회차를 찾을 수 없습니다.");
      return { seatLimit: row.seat_limit, countedSeats: row.counted_seats,
        remaining: Math.max(0, row.seat_limit - row.counted_seats), activeOrderId: row.active_order_id };
    },
  });
}

export async function handleMyQuota(request: Request, deps: () => BookingTxDeps, rawSessionId: string): Promise<Response> {
  const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
  try {
    const id = normalizeOrderId(rawSessionId);
    const c = readCredentials(request.headers.get("cookie"));
    return Response.json(await getMyQuota(deps(), c, id), { headers });
  } catch (e) {
    if (!(e instanceof AppError)) console.error("[quota-read] failed:", e instanceof Error ? e.name : typeof e);
    const { status, body } = toErrorResponse(e);
    return Response.json(body, { status, headers: { ...headers, ...retryAfterHeader(e) } });
  }
}
