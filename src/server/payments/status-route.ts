/**
 * GET /api/v1/orders/{orderId}/payments/{paymentId} (API_SPEC §4.8). HTTP layer over ./status.ts.
 * Binding cookie (401) → identity session cookie (401) → ids (404 on a malformed id, existence not revealed).
 * GET only, no state change, so no CSRF token. `no-store`.
 */
import type { BookingTxDeps } from "../booking/tx";
import { BINDING_COOKIE, IDENTITY_SESSION_COOKIE, isValidBindingValue, isValidToken, readCookie } from "../lib/cookies";
import { sha256Hex } from "../lib/crypto/hmac";
import { AppError, retryAfterHeader, toErrorResponse } from "../lib/errors";
import { getPaymentStatus } from "./status";

export interface StatusRouteDeps {
  tx: () => BookingTxDeps;
}

function respond(body: unknown, status: number, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

export async function handlePaymentStatus(request: Request, params: { orderId: string; paymentId: string }, deps: StatusRouteDeps): Promise<Response> {
  try {
    const cookies = request.headers.get("cookie");
    const binding = readCookie(cookies, BINDING_COOKIE);
    if (!isValidBindingValue(binding ?? undefined))
      throw new AppError("BROWSER_BINDING_REQUIRED", "브라우저 확인이 필요합니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.");
    const token = readCookie(cookies, IDENTITY_SESSION_COOKIE);
    if (!isValidToken(token)) throw new AppError("IDENTITY_SESSION_REQUIRED", "본인인증이 필요합니다.");
    const body = await getPaymentStatus(
      { tx: deps.tx() },
      { orderId: params.orderId.toLowerCase(), paymentId: params.paymentId.toLowerCase(), sessionTokenHash: sha256Hex(token), bindingHash: sha256Hex(binding!) },
    );
    return respond(body, 200);
  } catch (e) {
    if (!(e instanceof AppError)) console.error("[payment-status] failed:", e instanceof Error ? e.name : typeof e);
    const { status, body } = toErrorResponse(e);
    return respond(body, status, retryAfterHeader(e));
  }
}
