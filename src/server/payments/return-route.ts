/**
 * GET/POST /payments/return/{provider}/success|fail (API_SPEC §3.4, §4.7). HTTP layer over ./return-flow.ts.
 *
 * - No CSRF / session cookie is required (cross-site top-level navigation from the PG). The binding cookie is read only
 *   to REFUSE a mismatch (A-058); its absence is allowed.
 * - Parameters: success `paymentKey`, `orderId`, `amount`; fail `code`, `message` (ignored), `orderId`. GET query; a
 *   form-encoded POST body is also read (§3.4 "GET/POST").
 * - Always answers 303 to a same-origin page built by the server (no open redirect): the order's result page
 *   `/booking/orders/{orderId}/result?paymentId=…`, or `/booking?paymentReturn=invalid` when no attempt can be named.
 *   The PG values (paymentKey) never go into the Location. `no-store` + `no-referrer` (the URL carries the paymentKey).
 */
import { BINDING_COOKIE, isValidBindingValue, readCookie } from "../lib/cookies";
import { sha256Hex } from "../lib/crypto/hmac";
import type { PaymentProviderName } from "./providers/types";
import { processFailReturn, processSuccessReturn, RETURN_NONCE_PARAM, type ReturnFlowDeps, type ReturnResult } from "./return-flow";

export interface ReturnRouteDeps {
  appOrigin: () => string;
  /** Which provider this deployment runs; a return for another provider path is refused without DB access. */
  provider: () => PaymentProviderName;
  flow: () => ReturnFlowDeps;
}

const HEADERS = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
const MAX_FORM_BYTES = 4096;

export function providerOfPath(segment: string): PaymentProviderName | null {
  return segment === "toss" ? "TOSS" : segment === "mock" ? "MOCK" : null;
}

export function returnLocation(appOrigin: string, r: ReturnResult): string {
  if (r.kind === "invalid") return `${appOrigin}/booking?paymentReturn=invalid`;
  return `${appOrigin}/booking/orders/${encodeURIComponent(r.orderId)}/result?paymentId=${encodeURIComponent(r.paymentId)}`;
}

function redirect(location: string): Response {
  return new Response(null, { status: 303, headers: { ...HEADERS, Location: location } });
}

async function params(request: Request): Promise<URLSearchParams> {
  const url = new URL(request.url);
  if (request.method !== "POST") return url.searchParams;
  const type = (request.headers.get("content-type") ?? "").toLowerCase();
  if (!type.startsWith("application/x-www-form-urlencoded")) return url.searchParams;
  const text = await request.text();
  return Buffer.byteLength(text, "utf8") > MAX_FORM_BYTES ? new URLSearchParams() : new URLSearchParams(text);
}

function bindingHashOf(request: Request): string | null {
  const b = readCookie(request.headers.get("cookie"), BINDING_COOKIE);
  return b !== null && isValidBindingValue(b) ? sha256Hex(b) : null;
}

/** A single value or null (a repeated parameter is ambiguous → treated as absent). */
function one(p: URLSearchParams, name: string): string | null {
  const all = p.getAll(name);
  return all.length === 1 ? all[0] : null;
}

export async function handlePaymentReturn(request: Request, segment: string, kind: "success" | "fail", deps: ReturnRouteDeps): Promise<Response> {
  const origin = deps.appOrigin();
  const provider = providerOfPath(segment);
  if (provider === null || provider !== deps.provider()) return redirect(returnLocation(origin, { kind: "invalid", reason: "PROVIDER_MISMATCH" }));
  try {
    const p = await params(request);
    const merchantPaymentRef = one(p, "orderId");
    const bindingHash = bindingHashOf(request);
    const nonce = one(p, RETURN_NONCE_PARAM);
    if (merchantPaymentRef === null) return redirect(returnLocation(origin, { kind: "invalid", reason: "INVALID_INPUT" }));
    const flow = deps.flow();
    const r =
      kind === "success"
        ? await (async () => {
            const paymentKey = one(p, "paymentKey");
            const amount = one(p, "amount");
            if (paymentKey === null || amount === null) return { kind: "invalid", reason: "INVALID_INPUT" } as const;
            return processSuccessReturn(flow, { provider, merchantPaymentRef, providerPaymentId: paymentKey, amountRaw: amount, bindingHash, nonce });
          })()
        : await processFailReturn(flow, { provider, merchantPaymentRef, code: one(p, "code"), bindingHash, nonce });
    if (r.kind === "invalid") console.warn(`[payment-return] ${kind} refused: ${r.reason}`);
    return redirect(returnLocation(origin, r));
  } catch (e) {
    // Before Tx1 commits nothing was written; after it, return-flow already contains its own errors.
    console.error(`[payment-return] ${kind} failed:`, e instanceof Error ? e.name : typeof e);
    return redirect(returnLocation(origin, { kind: "invalid", reason: "INVALID_INPUT" }));
  }
}
