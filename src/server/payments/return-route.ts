/**
 * GET /api/v1/payments/return/toss/{success|fail} — Toss payment window redirects (API_SPEC §3.4, §4.7 base only;
 * Step 6 unit 4). NOT a payment result: this route changes nothing, confirms nothing, calls no provider, and never
 * shows success. It only maps the Toss `orderId` (= payments.merchant_payment_ref) to NAZIR's order and sends the
 * browser (303) to the neutral result page, which says "확인 중". The query (paymentKey, amount, code, message) is not
 * forwarded, logged or trusted; the server-side confirmation that would read it is Unit 5.
 */
import type { SqlExecutor } from "../db/sql";
import { runBookingTx, type BookingTxDeps } from "../booking/tx";

export interface ReturnRouteDeps {
  appOrigin: () => string;
  tx: () => BookingTxDeps;
}

const REF = /^nzp_[A-Za-z0-9_-]{24}$/;

function redirect(location: string): Response {
  return new Response(null, {
    status: 303,
    headers: { Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
}

export async function handleTossReturn(request: Request, params: { result: string }, deps: ReturnRouteDeps): Promise<Response> {
  const origin = deps.appOrigin();
  if (params.result !== "success" && params.result !== "fail") return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  const ref = new URL(request.url).searchParams.get("orderId");
  if (!ref || !REF.test(ref)) return redirect(`${origin}/booking?payment=unknown`);
  let orderId: string | null = null;
  try {
    orderId = await runBookingTx(deps.tx(), {
      name: "payment.return.lookup",
      fn: async (tx: SqlExecutor) => {
        const [p] = await tx<{ order_id: string }>(`SELECT "order_id" FROM "payments" WHERE "merchant_payment_ref" = $1`, [ref]);
        return p?.order_id ?? null;
      },
    });
  } catch (e) {
    console.error("[payment-return] lookup failed:", e instanceof Error ? e.name : typeof e);
    return redirect(`${origin}/booking?payment=unknown`);
  }
  if (!orderId) return redirect(`${origin}/booking?payment=unknown`);
  return redirect(`${origin}/booking/orders/${orderId}/result?return=${params.result}`);
}
