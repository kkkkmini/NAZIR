/**
 * 관리자 전용 API 클라이언트 (브라우저).
 *
 * 서버 계약 (src/server/admin/**):
 * - 인증: HttpOnly `__Host-nz_admin` 쿠키(SameSite=Strict). 브라우저가 자동 전송하며 JS는 토큰을 볼 수 없다.
 * - 변경(POST): Origin 일치 + `X-CSRF-Token`(= /bootstrap이 브라우저 바인딩 쿠키에 묶어 발급한 HMAC).
 * - 응답 오류 본문: `{ error: { code, message, details } }`.
 *
 * 보안 원칙:
 * - CSRF 토큰은 모듈 메모리에만 둔다(localStorage/sessionStorage 미사용). 비밀번호·MFA 비밀·토큰은 로그에 남기지 않는다.
 * - 모든 요청은 `cache: "no-store"`. CSRF 거부는 토큰을 새로 받아 한 번만 재시도한다(그 외 재시도 없음 — 중복 변경 방지).
 * - 401 응답은 `/admin/me`로 세션을 다시 확인한다.
 */

export interface ApiErrorBody {
  error?: { code?: unknown; message?: unknown; details?: unknown };
}

/** 서버 오류 코드 + 클라이언트 합성 코드(NETWORK_ERROR, INVALID_RESPONSE). */
export class AdminApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Record<string, unknown>;
  readonly retryAfterSeconds: number | null;
  constructor(status: number, code: string, message: string, details: Record<string, unknown> = {}, retryAfterSeconds: number | null = null) {
    super(message);
    this.name = "AdminApiError";
    this.status = status;
    this.code = code;
    this.details = details;
    this.retryAfterSeconds = retryAfterSeconds;
  }
  /** 서버가 details.reason을 준 경우(INVALID_STATE_TRANSITION, REFUND_NOT_ELIGIBLE 등). */
  get reason(): string | null {
    return typeof this.details.reason === "string" ? this.details.reason : null;
  }
}

export type SessionEvent = "expired";

export interface ClientDeps {
  fetch: typeof fetch;
  base: string;
  /** 세션 만료 감지 시 호출(로그인 화면 이동). */
  onSessionEvent?: (event: SessionEvent) => void;
  onReauthRequired?: () => Promise<boolean>;
}

const API_BASE = "/api/v1";

function toError(status: number, body: unknown, retryAfter: string | null): AdminApiError {
  const e = (body as ApiErrorBody | null)?.error;
  const code = typeof e?.code === "string" ? e.code : status >= 500 ? "INTERNAL_ERROR" : "UNKNOWN_ERROR";
  const message = typeof e?.message === "string" ? e.message : "요청을 처리하지 못했습니다.";
  const details = e?.details && typeof e.details === "object" && !Array.isArray(e.details) ? (e.details as Record<string, unknown>) : {};
  const fromDetails = typeof details.retryAfterSeconds === "number" ? details.retryAfterSeconds : null;
  const fromHeader = retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) : null;
  return new AdminApiError(status, code, message, details, fromHeader ?? fromDetails);
}

async function readJson(res: Response): Promise<unknown> {
  if (res.status === 204) return null;
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new AdminApiError(res.status, "INVALID_RESPONSE", "서버 응답을 해석할 수 없습니다.");
  }
}

export interface RequestOptions {
  method?: "GET" | "POST";
  body?: unknown;
  /** 서버가 Idempotency-Key를 요구하는 요청(환불 요청 기록). 같은 제출의 재시도에는 같은 키를 쓴다. */
  idempotencyKey?: string;
  /** true면 401을 세션 이벤트로 바꾸지 않는다(로그인·me 확인 자체). */
  skipSessionCheck?: boolean;
  signal?: AbortSignal;
}

export function createAdminClient(deps: ClientDeps) {
  let csrfToken: string | null = null;
  let csrfInFlight: Promise<string> | null = null;

  async function csrf(force = false): Promise<string> {
    if (!force && csrfToken) return csrfToken;
    if (!csrfInFlight) {
      csrfInFlight = (async () => {
        const res = await deps.fetch(`${deps.base}/bootstrap`, { method: "GET", credentials: "same-origin", cache: "no-store" });
        const body = await readJson(res);
        if (!res.ok) throw toError(res.status, body, res.headers.get("retry-after"));
        const token = (body as { csrfToken?: unknown } | null)?.csrfToken;
        if (typeof token !== "string" || !token) throw new AdminApiError(res.status, "INVALID_RESPONSE", "보안 토큰을 받지 못했습니다.");
        csrfToken = token;
        return token;
      })().finally(() => {
        csrfInFlight = null;
      });
    }
    return csrfInFlight;
  }

  async function send(path: string, opts: RequestOptions, retried: boolean, reauthRetried=false): Promise<unknown> {
    const method = opts.method ?? "GET";
    const headers: Record<string, string> = { Accept: "application/json" };
    if (method === "POST") {
      headers["Content-Type"] = "application/json";
      headers["X-CSRF-Token"] = await csrf();
      if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;
    }
    let res: Response;
    try {
      res = await deps.fetch(`${deps.base}${path}`, {
        method,
        headers,
        body: method === "POST" ? JSON.stringify(opts.body ?? {}) : undefined,
        credentials: "same-origin",
        cache: "no-store",
        signal: opts.signal,
      });
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") throw e;
      throw new AdminApiError(0, "NETWORK_ERROR", "네트워크 연결을 확인한 뒤 다시 시도해 주세요.");
    }
    const body = await readJson(res);
    if (res.ok) return body;
    const err = toError(res.status, body, res.headers.get("retry-after"));
    // CSRF 토큰 회전·바인딩 쿠키 재발급: 새 토큰으로 한 번만 재시도(서버가 변경 전에 거부한 요청이므로 안전).
    if (err.code === "CSRF_REJECTED" && method === "POST" && !retried) {
      await csrf(true);
      return send(path, opts, true, reauthRetried);
    }
    // The dedicated error is issued before a protected operation commits (including rollback).
    // Retry exactly once, preserving input/idempotency key, only after explicit successful verification.
    if(err.code==="ADMIN_REAUTH_REQUIRED"&&!reauthRetried&&!opts.skipSessionCheck&&deps.onReauthRequired){
      if(opts.signal?.aborted)throw new DOMException("Aborted","AbortError");
      if(await deps.onReauthRequired()){
        if(opts.signal?.aborted)throw new DOMException("Aborted","AbortError");
        return send(path,opts,retried,true);
      }
      throw new AdminApiError(403,"ADMIN_REAUTH_CANCELLED","이메일 인증이 취소되었습니다.");
    }
    if (err.status === 401 && err.code === "ADMIN_AUTH_REQUIRED" && !opts.skipSessionCheck) {
      const stillSignedIn = await me().then(
        () => true,
        (sessionError: unknown) => {
          if (sessionError instanceof AdminApiError && sessionError.status === 401) return false;
          throw sessionError;
        },
      );
      if (stillSignedIn) {
        throw new AdminApiError(403, "ADMIN_PERMISSION_DENIED", "이 작업을 수행할 권한이 없습니다.");
      }
      deps.onSessionEvent?.("expired");
    }
    throw err;
  }

  function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
    return send(path, opts, false) as Promise<T>;
  }

  function me() {
    return request<AdminMe>("/admin/me", { skipSessionCheck: true });
  }

  return {
    request,
    me,
    /** 로그아웃 후 바인딩·CSRF는 유지해도 되지만 메모리 토큰은 비운다. */
    resetCsrf() {
      csrfToken = null;
    },
  };
}

export type AdminClient = ReturnType<typeof createAdminClient>;

export interface AdminMe {
  id: string;
  name: string;
  role: "STAFF" | "SUPER_ADMIN";
}

let shared: AdminClient | null = null;
let reauthListener:(()=>Promise<boolean>)|null=null;
export function setReauthListener(listener:(()=>Promise<boolean>)|null):void{reauthListener=listener;}

let sessionListener: ((e: SessionEvent) => void) | null = null;

/** 브라우저 전역 단일 클라이언트(CSRF 토큰 메모리 공유). */
export function adminClient(): AdminClient {
  if (!shared) {
    shared = createAdminClient({
      fetch: (...args) => fetch(...args),
      base: API_BASE,
      onSessionEvent: (e) => sessionListener?.(e),
      onReauthRequired:()=>reauthListener?.()??Promise.resolve(false),
    });
  }
  return shared;
}

export function setSessionListener(listener: ((e: SessionEvent) => void) | null): void {
  sessionListener = listener;
}

/** 브라우저 crypto 기반 Idempotency-Key (서버 parseIdempotencyKey 형식에 맞는 UUID). */
export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}
