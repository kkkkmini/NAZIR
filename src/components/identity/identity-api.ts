"use client";

/**
 * 본인인증 API 브라우저 클라이언트(API_SPEC §4.1~4.2). 같은 출처 쿠키(__Host-nz_bind, __Host-nz_idv)를 쓴다.
 * - 성공 여부·목적·만료는 서버 응답으로만 정한다. verificationId는 성공의 증거가 아니다.
 * - returnUrl은 보내지 않는다(서버가 정한다).
 * - CSRF 토큰은 메모리에만 두고, 바인딩·CSRF 거부 시 bootstrap을 다시 받아 한 번만 재시도한다.
 */
import type { ApiClaimResponse, ApiIdentityPurpose, ApiIdentitySession, ApiStartVerificationResponse } from "@/server/api-contract/identity";

const BASE = "/api/v1";

export class IdentityApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message: string,
    /** 서버 오류 본문의 details(예: unavailableSeatIds, activeOrderId). 값은 서버가 준 그대로이며 검증 후 사용한다. */
    readonly details: Record<string, unknown> = {},
    /** Retry-After 헤더(초). 없으면 null. */
    readonly retryAfterSec: number | null = null,
  ) {
    super(message);
  }
}

/** 네트워크 실패·형식 오류 */
const NETWORK = "NETWORK_ERROR";
const RETRY_WITH_FRESH_BOOTSTRAP = new Set(["CSRF_REJECTED", "BROWSER_BINDING_REQUIRED"]);

let csrfToken: string | null = null;

async function call<T>(path: string, init: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(BASE + path, { ...init, credentials: "same-origin", cache: "no-store" });
  } catch {
    throw new IdentityApiError(NETWORK, 0, "네트워크 연결을 확인한 뒤 다시 시도해 주세요.");
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {}
  if (!res.ok) {
    const err = (body as { error?: { code?: unknown; message?: unknown; details?: unknown } } | null)?.error;
    const retry = Number(res.headers.get("retry-after"));
    throw new IdentityApiError(
      typeof err?.code === "string" ? err.code : "INTERNAL_ERROR",
      res.status,
      typeof err?.message === "string" ? err.message : "일시적인 오류가 발생했습니다.",
      err?.details && typeof err.details === "object" && !Array.isArray(err.details) ? (err.details as Record<string, unknown>) : {},
      Number.isFinite(retry) && retry > 0 ? retry : null,
    );
  }
  return body as T;
}

export async function bootstrap(force = false): Promise<string> {
  if (csrfToken && !force) return csrfToken;
  const r = await call<{ csrfToken?: unknown }>("/bootstrap", { method: "GET" });
  if (typeof r?.csrfToken !== "string" || !r.csrfToken) throw new IdentityApiError(NETWORK, 0, "일시적인 오류가 발생했습니다.");
  csrfToken = r.csrfToken;
  return csrfToken;
}

async function post<T>(path: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const token = await bootstrap(attempt > 0);
    try {
      return await call<T>(path, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json", "X-CSRF-Token": token },
        body: JSON.stringify(body),
      });
    } catch (e) {
      if (attempt === 0 && e instanceof IdentityApiError && RETRY_WITH_FRESH_BOOTSTRAP.has(e.code)) continue;
      throw e;
    }
  }
}

/**
 * 같은 출처 JSON POST(CSRF·바인딩 재시도 포함). 추가 헤더(예: Idempotency-Key)는 재시도에도 같은 값으로 보낸다.
 * 결제 시작(POST /orders/{id}/payments)처럼 본인인증 세션 쿠키를 쓰는 다른 API도 이 경로를 쓴다.
 */
export function apiPost<T>(path: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
  return post<T>(path, body, headers);
}

export async function startVerification(purpose: ApiIdentityPurpose, kakao=false): Promise<ApiStartVerificationResponse> {
  const r = await post<ApiStartVerificationResponse>(kakao?"/identity-verifications/kakao/start":"/identity-verifications", { purpose });
  if (!r || r.launch?.type !== "redirect" || typeof r.launch.url !== "string") throw new IdentityApiError(NETWORK, 0, "본인인증을 시작할 수 없습니다. 잠시 후 다시 시도해 주세요.");
  return r;
}

/**
 * claim은 같은 vid로 한 번만 보낸다(StrictMode·재렌더 중복 방지). 세션 조회 뒤에는 같은 claim을 다시 쓸 수 없기 때문이다.
 * 재시도(retry=true)는 이전 시도가 실패했을 때만 새로 보낸다.
 */
const claims = new Map<string, Promise<ApiClaimResponse>>();
export function claimVerification(vid: string, retry = false): Promise<ApiClaimResponse> {
  const existing = claims.get(vid);
  if (existing && !retry) return existing;
  const p = post<ApiClaimResponse>(`/identity-verifications/${encodeURIComponent(vid)}/claim`, {});
  claims.set(vid, p);
  return p;
}

/**
 * 이 탭에서 claim에 성공한 vid와 목적(sessionStorage). A7 새로고침 때 claim을 다시 보내지 않고 서버 세션을 먼저 확인하는 데만 쓴다.
 * 이 값만으로 성공을 표시하지 않는다: 서버 세션(GET /identity-session)이 유효하고 목적이 같을 때만 성공이다.
 * 서버 세션 응답에는 발급 근거(verificationId)가 없어, vid와 세션의 일치는 같은 탭의 이 기록으로만 이어 본다(백엔드 협의 사항).
 */
const CLAIMED_KEY = "nazir.identity.claimed";
export function rememberClaimed(vid: string, purpose: ApiIdentityPurpose) {
  try {
    window.sessionStorage.setItem(CLAIMED_KEY, JSON.stringify({ vid, purpose }));
  } catch {}
}
export function readClaimed(): { vid: string; purpose: ApiIdentityPurpose } | null {
  try {
    const v = JSON.parse(window.sessionStorage.getItem(CLAIMED_KEY) ?? "null");
    return v && typeof v.vid === "string" && (v.purpose === "BOOKING" || v.purpose === "LOOKUP") ? v : null;
  } catch {
    return null;
  }
}

/** 현재 인증 세션. 없거나 만료면 null(IDENTITY_SESSION_REQUIRED). 그 외 오류는 던진다. */
export async function getIdentitySession(): Promise<ApiIdentitySession | null> {
  try {
    return await call<ApiIdentitySession>("/identity-session", { method: "GET" });
  } catch (e) {
    if (e instanceof IdentityApiError && e.code === "IDENTITY_SESSION_REQUIRED") return null;
    throw e;
  }
}

/** A4-1 임시 처리용: LOOKUP 목적이고 아직 만료되지 않은 세션만 조회 인증 완료로 인정한다(BOOKING 세션은 인정하지 않음). */
export function asLookupSession(s: ApiIdentitySession | null, nowMs: number): ApiIdentitySession | null {
  return s && s.purpose === "LOOKUP" && Date.parse(s.expiresAt) > nowMs ? s : null;
}

/** 테스트 전용: 모듈 상태 초기화 */
export function __resetIdentityApiForTest() {
  csrfToken = null;
  claims.clear();
}
