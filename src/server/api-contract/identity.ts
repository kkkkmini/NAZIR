/**
 * 본인인증·인증 세션 API 계약 — docs/API_SPEC.md §3.1~3.4, §4.1~4.2 기준.
 * 2026-11-28 통합 브랜치(2d9f95d)의 실제 핸들러(src/server/identity/{bootstrap,start,session,callback}.ts)와 대조했다.
 * 화면(A3-2·A4-1·A7)은 이 타입을 직접 쓰지 않고 src/components/identity/identity-api.ts를 거친다.
 */
export type ApiIdentityPurpose = "BOOKING" | "LOOKUP";

/** GET /bootstrap — 바인딩 쿠키 발급(없을 때만, 유효하면 재사용), CSRF 토큰 반환. Cache-Control: no-store. */
export interface ApiBootstrap {
  csrfToken: string;
}

/** POST /identity-verifications { purpose } — 헤더 X-CSRF-Token, 바인딩 쿠키 필요. body 키는 purpose 하나뿐. */
export interface ApiStartVerificationRequest {
  purpose: ApiIdentityPurpose;
}
/** 핸들러 응답(start.ts). launch.type은 현재 "redirect"만 있다. Mock은 같은 출처, 그 외 Provider는 https만 허용. */
export interface ApiStartVerificationResponse {
  verificationId: string;
  purpose: ApiIdentityPurpose;
  expiresAt: string;
  launch: { type: "redirect"; url: string };
}

/**
 * POST /identity-verifications/{id}/claim — body 비어 있음 또는 {}. 성공 시 __Host-nz_idv 쿠키.
 * 응답이 유실돼 같은 브라우저가 다시 claim하면, 아직 쓰지 않은 세션의 토큰을 회전해 같은 형식으로 돌려준다.
 */
export interface ApiClaimResponse {
  purpose: ApiIdentityPurpose;
  expiresAt: string;
  displayName: string | null;
  /** 본인 이름 전체(세션 소유자 본인에게만, 2026-12-05). 삭제·복호화 불가면 null. */
  fullName?: string | null;
}

/** GET /identity-session — 세션 없음·만료·바인딩 불일치는 401 IDENTITY_SESSION_REQUIRED. */
export interface ApiIdentitySession {
  purpose: ApiIdentityPurpose;
  expiresAt: string;
  displayName: string | null;
  /** 본인 이름 전체(세션 소유자 본인에게만, 2026-12-05). 삭제·복호화 불가면 null. */
  fullName?: string | null;
}

/** 인증 관련 오류 코드(API §2.1, 실제 핸들러 기준). 화면 문구 매핑은 화면 컴포넌트에서 한다. */
export type ApiIdentityErrorCode =
  | "VALIDATION_FAILED" // 400
  | "IDENTITY_SESSION_REQUIRED" // 401 세션 없음·만료
  | "BROWSER_BINDING_REQUIRED" // 401 바인딩 쿠키 없음
  | "BROWSER_BINDING_MISMATCH" // 401 다른 브라우저의 인증
  | "CSRF_REJECTED" // 403 Origin/CSRF 검증 실패
  | "SESSION_PURPOSE_MISMATCH" // 403
  | "NOT_FOUND" // 404 claim 대상 없음
  | "REQUEST_IN_PROGRESS" // 409 같은 목적의 시작이 진행 중
  | "IDENTITY_VERIFICATION_FAILED" // 422 실패·만료·재사용·취소(서버가 구분하지 않음)
  | "IDENTITY_START_FAILED" // 502 Provider가 시작을 거부
  | "RATE_LIMITED" // 429
  | "RATE_LIMIT_UNAVAILABLE" // 503
  | "PROVIDER_UNAVAILABLE"; // 503
