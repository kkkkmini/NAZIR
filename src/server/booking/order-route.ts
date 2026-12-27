/**
 * POST /api/v1/orders (API_SPEC §4.4). HTTP layer over createOrder (./create-order.ts).
 *
 * Checks before any database work, in this order (each failure writes nothing and consumes no rate limit):
 *   1. browser binding cookie                     → 401 BROWSER_BINDING_REQUIRED
 *   2. Origin + CSRF token (bound to the binding) → 403 CSRF_REJECTED
 *   3. identity session cookie present            → 401 IDENTITY_SESSION_REQUIRED
 *   4. Idempotency-Key                            → 400 IDEMPOTENCY_KEY_INVALID
 *   5. JSON body {sessionId, sessionSeatIds}      → 400 VALIDATION_FAILED (canonicalised: seat order irrelevant)
 * then createOrder's single transaction (session, idempotency, rate limits, sales, quota, seats, writes).
 *
 * 201 + the order body + `Set-Cookie: __Host-nz_oa_<id>` (the order access session; also renewed on an exact replay
 * from the same browser). 429/503 carry `Retry-After` when the error states one (ORDER_CREATION_LIMITED,
 * DATABASE_BUSY). Responses are `no-store`. Nothing internal (SQL, constraint names, tokens, personal data) is returned
 * or logged; an unexpected error is a generic 500 and only its class name is logged.
 */
import { BINDING_COOKIE, IDENTITY_SESSION_COOKIE, isValidBindingValue, isValidToken, readCookie, serializeHostCookie } from "../lib/cookies";
import { sha256Hex } from "../lib/crypto/hmac";
import { assertCsrf } from "../lib/csrf";
import { AppError, retryAfterHeader, toErrorResponse } from "../lib/errors";
import type { SecurityConfig } from "../lib/secrets";
import { createOrder, parseCreateOrderBody, type CreateOrderDeps } from "./create-order";
import { idempotencyKeyHash, parseIdempotencyKey } from "./idempotency";
import {parseTransferContact,manualTransferDevEnabled} from "./manual-transfer-customer";
import {reportTransfer} from "./manual-transfer-report";
import {normalizeOrderId} from "./order-read-access";
import { SPECIAL_DISCOUNTS, validFamilyMemberName, type SpecialDiscount } from "../../shared/launch-discounts";
import { validPolicyAcceptance, type PolicyAcceptance } from "../../shared/launch-policy";

export const MAX_ORDER_BODY_BYTES = 4096;

export interface OrderRouteDeps {
  security: () => SecurityConfig;
  /** Throws on a configuration problem; a rate-limit configuration failure must surface as RateLimitConfigUnavailable. */
  order: () => CreateOrderDeps;
  /** App wiring must enforce independent abuse counters before business processing. */
  /** Optional, best-effort post-commit analytics; never a booking dependency. */
  onCreated?: (request: Request, orderId: string) => void;
  limitRequest?: (request:Request, tokenHash:string, bindingHash:string) => Promise<void>;
}

/** Thrown by `order()` when the rate-limit configuration is unusable: fail closed with 503 RATE_LIMIT_UNAVAILABLE. */
export class RateLimitConfigUnavailable extends Error {
  constructor() {
    super("rate limit configuration unavailable");
    this.name = "RateLimitConfigUnavailable";
  }
}

function respond(body: unknown, status: number, headers: Record<string, string> = {}, cookie?: string): Response {
  const h = new Headers({ "Cache-Control": "no-store", ...headers });
  if (cookie) h.append("Set-Cookie", cookie);
  return Response.json(body, { status, headers: h });
}

function fail(e: unknown): Response {
  if (e instanceof RateLimitConfigUnavailable) {
    console.error("[order-create] rate limit configuration unavailable");
    e = new AppError("RATE_LIMIT_UNAVAILABLE", "일시적으로 요청을 처리할 수 없습니다. 잠시 후 다시 시도해 주세요.");
  } else if (!(e instanceof AppError)) {
    console.error("[order-create] failed:", e instanceof Error ? e.name : typeof e);
  }
  const { status, body } = toErrorResponse(e);
  return respond(body, status, retryAfterHeader(e));
}

async function readJson(request: Request): Promise<unknown> {
  const invalid = () => new AppError("VALIDATION_FAILED", "요청 형식이 올바르지 않습니다.");
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) throw invalid();
  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > MAX_ORDER_BODY_BYTES) throw invalid();
  try {
    return JSON.parse(text);
  } catch {
    throw invalid();
  }
}

export async function handleCreateOrder(request: Request, deps: OrderRouteDeps, manual=false): Promise<Response> {
  try {
    if(!manual&&manualTransferDevEnabled(process.env))throw new AppError("INVALID_STATE_TRANSITION","계좌이체 예매 경로를 사용해 주세요.");
    const cookies = request.headers.get("cookie");
    const binding = readCookie(cookies, BINDING_COOKIE);
    if (!isValidBindingValue(binding ?? undefined))
      throw new AppError("BROWSER_BINDING_REQUIRED", "브라우저 확인이 필요합니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.");
    const security = deps.security();
    assertCsrf(request.headers, security.appOrigin, security.csrfKeys, binding);
    const token = readCookie(cookies, IDENTITY_SESSION_COOKIE);
    if (!isValidToken(token)) throw new AppError("IDENTITY_SESSION_REQUIRED", "본인인증이 필요합니다.");
    await deps.limitRequest?.(request,sha256Hex(token),sha256Hex(binding!));
    const key = parseIdempotencyKey(request.headers.get("idempotency-key"));
    const raw=await readJson(request);
    let transferContact:ReturnType<typeof parseTransferContact>|undefined;
    let body;
    let policyAcceptance: PolicyAcceptance | undefined;
    let discount: {requested: SpecialDiscount | null; evidenceAcknowledged:boolean; expectedTotal:number; familyMemberName?:string} | undefined;
    if(manual){
      if(!manualTransferDevEnabled(process.env))throw new AppError("INVALID_STATE_TRANSITION","계좌이체 예매가 활성화되지 않았습니다.");
      if(!raw||typeof raw!=="object"||Array.isArray(raw))throw new AppError("VALIDATION_FAILED","요청 형식이 올바르지 않습니다.");
      const {customerName,customerPhone,depositSenderName,policyAcceptance: acceptance,discount: rawDiscount,...booking}=raw as Record<string,unknown>;
      if (!validPolicyAcceptance(acceptance)) throw new AppError("VALIDATION_FAILED", "예매에 필요한 최신 약관 및 개인정보 항목을 확인하고 동의해 주세요.");
      policyAcceptance = acceptance;
      if (rawDiscount === undefined && process.env.VERCEL_ENV === "production") throw new AppError("VALIDATION_FAILED","최신 예매 화면을 새로고침해 주세요.");
      if (rawDiscount !== undefined) {
        if (!rawDiscount || typeof rawDiscount !== "object" || Array.isArray(rawDiscount)) throw new AppError("VALIDATION_FAILED","할인 정보를 확인해 주세요.");
        const d = rawDiscount as Record<string,unknown>;
        if (Object.keys(d).some(key=>!["evidenceAcknowledged","expectedTotal","requested","familyMemberName"].includes(key)) || (d.requested !== null && !SPECIAL_DISCOUNTS.includes(d.requested as SpecialDiscount)) || typeof d.evidenceAcknowledged !== "boolean" || typeof d.expectedTotal !== "number" || !Number.isSafeInteger(d.expectedTotal)) throw new AppError("VALIDATION_FAILED","할인 정보를 확인해 주세요.");
        if (d.requested === "NAZIR_FAMILY" ? !validFamilyMemberName(d.familyMemberName) : d.familyMemberName !== undefined) throw new AppError("VALIDATION_FAILED","나지르 관계자 이름을 확인해 주세요.");
        discount = {requested:d.requested as SpecialDiscount | null,evidenceAcknowledged:d.evidenceAcknowledged,expectedTotal:d.expectedTotal,...(validFamilyMemberName(d.familyMemberName)?{familyMemberName:d.familyMemberName.trim()}:{})};
      }
      transferContact=parseTransferContact({customerName,customerPhone,depositSenderName});body=parseCreateOrderBody(booking);
    }else body=parseCreateOrderBody(raw);

    const result = await createOrder({...deps.order(),allowManualTransfer:manual}, {
      sessionTokenHash: sha256Hex(token),
      bindingHash: sha256Hex(binding!),
      idempotencyKeyHash: idempotencyKeyHash(key),
      request: body,
      transferContact,
      policyAcceptance,
      discount,
    });
    if (!result.replayed) {
      try { deps.onCreated?.(request,result.body.orderId); } catch { /* analytics never blocks a booking */ }
    }
    const cookie = result.access ? serializeHostCookie(result.access.cookieName, result.access.token, result.access.maxAgeSeconds) : undefined;
    return respond(result.body, result.status, {}, cookie);
  } catch (e) {
    return fail(e);
  }
}

export async function handleTransferReport(request:Request,deps:OrderRouteDeps,rawId:string):Promise<Response>{
 try{
 if(!manualTransferDevEnabled(process.env))throw new AppError("INVALID_STATE_TRANSITION","계좌이체 예매가 활성화되지 않았습니다.");
 const id=normalizeOrderId(rawId);const cookies=request.headers.get("cookie");const binding=readCookie(cookies,BINDING_COOKIE);
 if(!isValidBindingValue(binding??undefined))throw new AppError("BROWSER_BINDING_REQUIRED","브라우저 확인이 필요합니다.");
 const security=deps.security();assertCsrf(request.headers,security.appOrigin,security.csrfKeys,binding);
 const token=readCookie(cookies,IDENTITY_SESSION_COOKIE);if(!isValidToken(token))throw new AppError("IDENTITY_SESSION_REQUIRED","카카오 인증이 필요합니다.");
 const tokenHash=sha256Hex(token),bindingHash=sha256Hex(binding!);await deps.limitRequest?.(request,tokenHash,bindingHash);
 return respond(await reportTransfer(deps.order().tx,id,{tokenHash,bindingHash}),200);
 }catch(e){return fail(e);}
}
