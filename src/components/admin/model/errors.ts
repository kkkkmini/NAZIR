import { AdminApiError } from "../api/client";
import { ERROR_TEXT, REASON_TEXT } from "./labels";

/** 운영자에게 보여줄 오류 문구: 사유 코드 안내 > 서버 메시지 > 코드별 기본 문구. 내부 예외 문자열은 노출하지 않는다. */
export function describeError(err: unknown): string {
  if (err instanceof AdminApiError) {
    const reason = err.reason ? REASON_TEXT[err.reason] : undefined;
    if (reason) return reason;
    if (err.code === "MFA_SESSION_REQUIRED" || err.code === "ADMIN_PERMISSION_DENIED" || err.code === "ADMIN_AUTH_UNAVAILABLE") return ERROR_TEXT[err.code];
    const base = ERROR_TEXT[err.code];
    // 서버 메시지는 한국어 안내일 때만 덧붙인다(영문 내부 문구·스택성 메시지는 운영자에게 보이지 않는다).
    const msg = err.message && err.message !== base && /[가-힣]/.test(err.message) && err.message.length <= 200 ? err.message : "";
    const text = [base, msg].filter(Boolean).join(" ") || "요청을 처리하지 못했습니다.";
    const wait = err.retryAfterSeconds ? ` (${err.retryAfterSeconds}초 후 재시도)` : "";
    return `${text}${wait}`;
  }
  if (err instanceof DOMException && err.name === "AbortError") return "요청이 취소되었습니다.";
  return "요청을 처리하지 못했습니다.";
}

export function errorCode(err: unknown): string | null {
  return err instanceof AdminApiError ? err.code : null;
}

/** 결과가 불확실한 오류(네트워크 끊김·서버 오류·혼잡): 변경 작업은 재시도 전에 재조회로 결과를 확인해야 한다. */
export function outcomeUncertain(err: unknown): boolean {
  if (!(err instanceof AdminApiError)) return true;
  return err.code === "NETWORK_ERROR" || err.code === "INVALID_RESPONSE" || err.status >= 500 || err.code === "REQUEST_IN_PROGRESS";
}
