/**
 * POST /api/v1/orders/{orderId}/payments (API_SPEC §4.6). HTTP layer over startPayment (./start-payment.ts).
 * Checks before any database work (each failure writes nothing): binding cookie (401) → Origin + CSRF (403) → identity
 * session cookie (401) → Idempotency-Key (400) → orderId format (400) → JSON body exactly `{ "methodType": "CARD" |
 * "EASY_PAY" }` (400 VALIDATION_FAILED for a malformed body, 422 PAYMENT_METHOD_NOT_ALLOWED for another method value).
 * The amount and the return URLs are decided by the server; the client sends neither. Responses are `no-store`.
 */
import { BINDING_COOKIE, IDENTITY_SESSION_COOKIE, isValidBindingValue, isValidToken, readCookie } from "../lib/cookies";
import { sha256Hex } from "../lib/crypto/hmac";
import { assertCsrf } from "../lib/csrf";
import { AppError, retryAfterHeader, toErrorResponse } from "../lib/errors";
import type { SecurityConfig } from "../lib/secrets";
import { idempotencyKeyHash, parseIdempotencyKey } from "../booking/idempotency";
import { REQUESTABLE_METHODS, type RequestableMethod } from "./method-config";
import { startPayment, type StartPaymentDeps } from "./start-payment";

export interface StartRouteDeps {
  security: () => SecurityConfig;
  start: () => StartPaymentDeps;
}

/** Thrown by `start()` when the rate-limit configuration is unusable: fail closed with 503 RATE_LIMIT_UNAVAILABLE. */
export class RateLimitConfigUnavailable extends Error {
  constructor() {
    super("rate limit configuration unavailable");
    this.name = "RateLimitConfigUnavailable";
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BODY_BYTES = 256;

function respond(body: unknown, status: number, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

export async function parseStartBody(request: Request): Promise<RequestableMethod> {
  const invalid = () => new AppError("VALIDATION_FAILED", "요청 형식이 올바르지 않습니다.");
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) throw invalid();
  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) throw invalid();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw invalid();
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw invalid();
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== "methodType" || typeof (body as { methodType: unknown }).methodType !== "string") throw invalid();
  const m = (body as { methodType: string }).methodType;
  if (!(REQUESTABLE_METHODS as readonly string[]).includes(m)) throw new AppError("PAYMENT_METHOD_NOT_ALLOWED", "지원하지 않는 결제수단입니다.");
  return m as RequestableMethod;
}

export async function handleStartPayment(request: Request, params: { orderId: string }, deps: StartRouteDeps): Promise<Response> {
  try {
    const cookies = request.headers.get("cookie");
    const binding = readCookie(cookies, BINDING_COOKIE);
    if (!isValidBindingValue(binding ?? undefined))
      throw new AppError("BROWSER_BINDING_REQUIRED", "브라우저 확인이 필요합니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.");
    const security = deps.security();
    assertCsrf(request.headers, security.appOrigin, security.csrfKeys, binding);
    const token = readCookie(cookies, IDENTITY_SESSION_COOKIE);
    if (!isValidToken(token)) throw new AppError("IDENTITY_SESSION_REQUIRED", "본인인증이 필요합니다.");
    const key = parseIdempotencyKey(request.headers.get("idempotency-key"));
    if (!UUID.test(params.orderId)) throw new AppError("VALIDATION_FAILED", "요청 형식이 올바르지 않습니다.", { field: "orderId" });
    const method = await parseStartBody(request);
    const result = await startPayment(deps.start(), {
      orderId: params.orderId.toLowerCase(),
      method,
      sessionTokenHash: sha256Hex(token),
      bindingHash: sha256Hex(binding!),
      idempotencyKeyHash: idempotencyKeyHash(key),
    });
    return respond(result.body, result.status);
  } catch (err) {
    let e = err;
    if (e instanceof RateLimitConfigUnavailable) {
      console.error("[payment-start] rate limit configuration unavailable");
      e = new AppError("RATE_LIMIT_UNAVAILABLE", "일시적으로 요청을 처리할 수 없습니다. 잠시 후 다시 시도해 주세요.");
    } else if (!(e instanceof AppError)) console.error("[payment-start] failed:", e instanceof Error ? e.name : typeof e);
    const { status, body } = toErrorResponse(e);
    return respond(body, status, retryAfterHeader(e));
  }
}
