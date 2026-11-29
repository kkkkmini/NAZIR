/**
 * GET /api/v1/payments/return/toss/{success|fail} — Toss payment window redirects (API_SPEC §3.4, §4.7; Step 6 unit 5).
 * No cookies are used (§3.4): the browser values are checked against the attempt they name, never trusted.
 *
 * success  ?paymentKey&orderId&amount(&paymentType) → strict format check → processSuccessReturn (Tx1 → COMMIT →
 *          PG confirm outside any transaction → Tx2 / proven failure / protected). Refresh, a second tab or a lost
 *          response re-enter the same idempotent flow. Then 303 to the result page, which shows the DB state.
 * fail     NOT failure evidence (?code&message&orderId — orderId may be missing on a buyer cancel): nothing is
 *          written, the attempt is not failed, the hold is not extended. 303 to the result page of that order.
 * The query (paymentKey, amount, code, message) is never forwarded, logged or put in the redirect URL.
 * Unknown / malformed references → 303 /booking?payment=unknown. Any other {result} → 404.
 */
import type { SqlExecutor } from "../db/sql";
import { runBookingTx, type BookingTxDeps } from "../booking/tx";
import { processSuccessReturn, type ConfirmFlowDeps } from "./confirm-flow";

export interface ReturnRouteDeps {
  appOrigin: () => string;
  tx: () => BookingTxDeps;
  /** null when this environment cannot confirm Toss payments (not configured for Toss): nothing is processed. */
  flow: () => ConfirmFlowDeps | null;
}

const REF = /^nzp_[A-Za-z0-9_-]{24}$/;
const PAYMENT_KEY = /^[\x21-\x7e]{1,200}$/;
const AMOUNT = /^[1-9][0-9]{0,15}$/;

function redirect(location: string): Response {
  return new Response(null, {
    status: 303,
    headers: { Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
}

async function orderOf(deps: ReturnRouteDeps, ref: string): Promise<string | null> {
  return runBookingTx(deps.tx(), {
    name: "payment.return.lookup",
    fn: async (tx: SqlExecutor) => {
      const [p] = await tx<{ order_id: string }>(`SELECT "order_id" FROM "payments" WHERE "merchant_payment_ref" = $1`, [ref]);
      return p?.order_id ?? null;
    },
  });
}

export async function handleTossReturn(request: Request, params: { result: string }, deps: ReturnRouteDeps): Promise<Response> {
  const origin = deps.appOrigin();
  if (params.result !== "success" && params.result !== "fail") return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  const q = new URL(request.url).searchParams;
  const unknown = redirect(`${origin}/booking?payment=unknown`);
  const ref = q.get("orderId");
  if (!ref || !REF.test(ref)) return unknown;
  const toResult = (orderId: string) => redirect(`${origin}/booking/orders/${orderId}/result?return=${params.result}`);

  try {
    if (params.result === "success") {
      const key = q.get("paymentKey");
      const amount = q.get("amount");
      const flow = deps.flow();
      if (key && amount && PAYMENT_KEY.test(key) && AMOUNT.test(amount) && flow) {
        const r = await processSuccessReturn(flow, { provider: "TOSS", merchantPaymentRef: ref, providerPaymentId: key, amount: BigInt(amount) });
        if (r.orderId) return toResult(r.orderId);
      }
    }
    const orderId = await orderOf(deps, ref);
    return orderId ? toResult(orderId) : unknown;
  } catch (e) {
    console.error("[payment-return] failed:", e instanceof Error ? e.name : typeof e);
    try {
      const orderId = await orderOf(deps, ref);
      return orderId ? toResult(orderId) : unknown;
    } catch {
      return unknown;
    }
  }
}
