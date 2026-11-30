/**
 * Mock payment window — POST /api/v1/mock/payments/checkout (local/test ONLY, Step 6; user approval 2026-11-29).
 *
 * Lets the frontend drive the whole booking flow in a browser without a PG: it plays the part of the Toss payment
 * window — "the buyer authenticated" (Mock ledger) — and sends the browser to the attempt's success / fail URL exactly
 * like Toss would. Everything after that is the REAL return route, Tx1, confirm (Mock provider), Tx2 and status API.
 *
 * Refusals (nothing written, nothing authorised):
 *   - 404 unless mock control routes are enabled (local/test) AND the payment provider is the Mock — Preview /
 *     Production never expose the route (the Mock provider itself also refuses to exist outside local/test);
 *   - 403 unless Origin is the app origin (a cross-site form cannot trigger it);
 *   - 401 without the browser binding cookie; 404 when the binding is not the order's (same access rule as the
 *     payment start: the order's own browser) or the attempt is unknown;
 *   - 409 unless the attempt is READY (single use), MOCK, and its checkout has not expired (DB clock).
 * Form fields: `orderId` (= checkout.orderId, merchant reference), `successUrl` / `failUrl` (= checkout.successUrl /
 * checkout.failUrl, exactly as the browser would hand them to the Toss SDK — accepted only when they are this origin's
 * mock return paths; the PG-style parameters are appended to them, so the server's return nonce travels like with Toss)
 * and `outcome`:
 *   APPROVE (card, SHINHAN) | APPROVE_EASY_PAY (TOSSPAY) | DISALLOWED (virtual account — must end in review) |
 *   DECLINE (confirm answers REJECT_CARD_COMPANY) | INDETERMINATE (confirm times out, PG did not process) |
 *   CANCEL (buyer closes the window → fail URL, code PAY_PROCESS_CANCELED).
 * DECLINE / INDETERMINATE use the Mock's call-order fault queue: fine for one developer, not for parallel checkouts.
 */
import { randomBytes } from "node:crypto";
import type { BookingTxDeps } from "../booking/tx";
import { runBookingTx } from "../booking/tx";
import { BINDING_COOKIE, isValidBindingValue, readCookie } from "../lib/cookies";
import { sha256Hex } from "../lib/crypto/hmac";
import { assertAllowedOrigin } from "../lib/csrf";
import type { MockPaymentProvider } from "./providers/mock";
import { MERCHANT_PAYMENT_REF } from "./providers/types";

export const MOCK_CHECKOUT_OUTCOMES = ["APPROVE", "APPROVE_EASY_PAY", "DISALLOWED", "DECLINE", "INDETERMINATE", "CANCEL"] as const;
export type MockCheckoutOutcome = (typeof MOCK_CHECKOUT_OUTCOMES)[number];

export interface MockCheckoutDeps {
  enabled: () => boolean;
  appOrigin: () => string;
  tx: () => BookingTxDeps;
  mock: () => MockPaymentProvider;
  random?: (n: number) => Buffer;
}

const HEADERS = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
const text = (status: number, body: string) => new Response(body, { status, headers: { ...HEADERS, "Content-Type": "text/plain; charset=utf-8" } });

export async function handleMockCheckout(request: Request, deps: MockCheckoutDeps): Promise<Response> {
  if (!deps.enabled()) return text(404, "Not Found");
  const origin = deps.appOrigin();
  try {
    assertAllowedOrigin(request.headers, origin);
  } catch {
    return text(403, "Forbidden");
  }
  const binding = readCookie(request.headers.get("cookie"), BINDING_COOKIE);
  if (binding === null || !isValidBindingValue(binding)) return text(401, "Browser binding required");
  const form = await request.formData().catch(() => null);
  const ref = form?.get("orderId");
  const outcome = form?.get("outcome");
  if (typeof ref !== "string" || !MERCHANT_PAYMENT_REF.test(ref) || typeof outcome !== "string" || !(MOCK_CHECKOUT_OUTCOMES as readonly string[]).includes(outcome))
    return text(400, "Bad Request");
  const successUrl = returnUrl(form?.get("successUrl"), `${origin}/payments/return/mock/success`);
  const failUrl = returnUrl(form?.get("failUrl"), `${origin}/payments/return/mock/fail`);
  if (!successUrl || !failUrl) return text(400, "Bad Request");

  const rows = await runBookingTx(deps.tx(), {
    name: "payment.mock.checkout",
    fn: (tx) =>
      tx<{ status: string; provider: string; amount: string; live: boolean; binding_hash: string }>(
        `SELECT p."status", p."provider", p."requested_amount"::text AS "amount", p."checkout_expires_at" > clock_timestamp() AS "live", s."browser_binding_hash" AS "binding_hash"
           FROM "payments" p JOIN "orders" o ON o."id" = p."order_id" JOIN "identity_sessions" s ON s."id" = o."identity_session_id"
          WHERE p."merchant_payment_ref" = $1`,
        [ref],
      ),
  });
  const p = rows[0];
  if (!p || p.binding_hash !== sha256Hex(binding)) return text(404, "Not Found");
  if (p.provider !== "MOCK" || p.status !== "READY" || !p.live) return text(409, "Payment attempt is not open");

  const go = (url: URL, add: Record<string, string>) => {
    for (const [k, v] of Object.entries(add)) url.searchParams.set(k, v);
    return new Response(null, { status: 303, headers: { ...HEADERS, Location: url.toString() } });
  };
  const o = outcome as MockCheckoutOutcome;
  if (o === "CANCEL") return go(failUrl, { code: "PAY_PROCESS_CANCELED", message: "사용자가 결제를 취소했습니다.", orderId: ref });

  const mock = deps.mock();
  const paymentKey = `mock_pk_${(deps.random ?? randomBytes)(18).toString("base64url")}`;
  const method =
    o === "APPROVE_EASY_PAY"
      ? { methodType: "EASY_PAY" as const, methodRaw: "간편결제", easyPayProvider: "TOSSPAY" }
      : o === "DISALLOWED"
        ? { methodType: "DISALLOWED" as const, methodRaw: "가상계좌" }
        : { methodType: "CARD" as const, methodRaw: "카드", cardCompany: "SHINHAN" };
  await mock.control.authorize({ providerPaymentId: paymentKey, merchantPaymentRef: ref, amount: BigInt(p.amount), method });
  if (o === "DECLINE") mock.control.queueConfirm({ kind: "decline", code: "REJECT_CARD_COMPANY" });
  if (o === "INDETERMINATE") mock.control.queueConfirm({ kind: "timeout_unprocessed" });
  return go(successUrl, { paymentKey, orderId: ref, amount: p.amount });
}

/** A client-supplied return URL is used only when it is exactly `expected` plus an optional `rn` query (no open redirect). */
function returnUrl(raw: FormDataEntryValue | null | undefined, expected: string): URL | null {
  if (raw === null || raw === undefined) return new URL(expected);
  if (typeof raw !== "string" || raw.length > 300) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (`${u.origin}${u.pathname}` !== expected || u.hash !== "") return null;
  const keys = [...u.searchParams.keys()];
  if (keys.some((k) => k !== "rn") || keys.length > 1) return null;
  return u;
}
