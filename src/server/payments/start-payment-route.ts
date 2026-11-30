/**
 * POST /api/v1/orders/{orderId}/payments (API_SPEC §4.6). Before any database work, in this order:
 *   binding cookie (401) → Origin + CSRF (403) → identity session cookie (401) → orderId format (400) →
 *   Idempotency-Key (400) → JSON body `{methodType, easyPayProvider?}` (400 / 422)
 * then startPayment's single transaction. The body carries ONLY the method the buyer chose in the Toss window; the
 * amount, order name and URLs are the server's. The response holds the public client key only, never a secret.
 */
import { BINDING_COOKIE, IDENTITY_SESSION_COOKIE, isValidBindingValue, isValidToken, readCookie } from "../lib/cookies";
import { sha256Hex } from "../lib/crypto/hmac";
import { assertCsrf } from "../lib/csrf";
import { AppError, retryAfterHeader, toErrorResponse } from "../lib/errors";
import type { SecurityConfig } from "../lib/secrets";
import { idempotencyKeyHash, parseIdempotencyKey } from "../booking/idempotency";
import { parseStartPaymentBody, startPayment, type StartPaymentDeps } from "./start-payment";

export interface StartPaymentRouteDeps {
  security: () => SecurityConfig;
  payment: () => StartPaymentDeps;
}

export const MAX_START_PAYMENT_BODY_BYTES = 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function respond(body: unknown, status: number, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

async function readJson(request: Request): Promise<unknown> {
  const invalid = () => new AppError("VALIDATION_FAILED", "요청 형식이 올바르지 않습니다.");
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) throw invalid();
  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > MAX_START_PAYMENT_BODY_BYTES) throw invalid();
  try {
    return JSON.parse(text);
  } catch {
    throw invalid();
  }
}

export async function handleStartPayment(request: Request, params: { orderId: string }, deps: StartPaymentRouteDeps): Promise<Response> {
  try {
    const cookies = request.headers.get("cookie");
    const binding = readCookie(cookies, BINDING_COOKIE);
    if (!isValidBindingValue(binding ?? undefined))
      throw new AppError("BROWSER_BINDING_REQUIRED", "브라우저 확인이 필요합니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.");
    const security = deps.security();
    assertCsrf(request.headers, security.appOrigin, security.csrfKeys, binding);
    const token = readCookie(cookies, IDENTITY_SESSION_COOKIE);
    if (!isValidToken(token)) throw new AppError("IDENTITY_SESSION_REQUIRED", "본인인증이 필요합니다.");
    if (!UUID.test(params.orderId)) throw new AppError("VALIDATION_FAILED", "요청 형식이 올바르지 않습니다.", { field: "orderId" });
    const key = parseIdempotencyKey(request.headers.get("idempotency-key"));
    const method = parseStartPaymentBody(await readJson(request));
    const result = await startPayment(deps.payment(), {
      orderId: params.orderId.toLowerCase(),
      sessionTokenHash: sha256Hex(token),
      bindingHash: sha256Hex(binding!),
      idempotencyKeyHash: idempotencyKeyHash(key),
      method,
    });
    return respond(result.body, result.status);
  } catch (e) {
    if (!(e instanceof AppError)) console.error("[payment-start] failed:", e instanceof Error ? e.name : typeof e);
    const { status, body } = toErrorResponse(e);
    return respond(body, status, retryAfterHeader(e));
  }
}
