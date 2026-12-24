/**
 * 화면 표시용 권한표 — 서버 src/server/admin/session-policy.ts(adminCan)를 그대로 옮긴 것이다.
 * 이 값은 버튼 노출·안내에만 쓰며, 실제 허용 여부는 매 요청 서버가 다시 판단한다(서버 403이 최종).
 * 서버 권한표가 바뀌면 이 파일과 tests/unit/admin/permissions.test.ts를 함께 갱신한다.
 */
import type { AdminRole } from "../api/types";

export type Capability =
  | "READ"
  | "BANK_RECEIPT_READ"
  | "BANK_RECEIPT_RECORD"
  | "BANK_RECEIPT_APPROVE"
  | "SEAT_BLOCK"
  | "SEAT_UNBLOCK"
  | "PAYMENT_REQUERY"
  | "REFUND_REQUEST"
  | "REFUND_VERIFY"
  | "REFUND_WITHDRAW"
  | "REVIEW_GENERAL"
  | "OUTBOX_RETRY"
  | "REVIEW_WITH_EVIDENCE"
  | "ADMIN_MANAGE"
  | "REFUND_RECORD"
  | "REFUND_APPROVE"
  | "REFUND_EXECUTE"
  | "SALES_CONTROL"
  | "CATALOG_EDIT"
  | "PII_REVEAL"
  | "AUDIT_READ";

const STAFF: ReadonlySet<Capability> = new Set<Capability>([
  "READ",
  "BANK_RECEIPT_READ",
  "BANK_RECEIPT_RECORD",
  "BANK_RECEIPT_APPROVE",
  "SEAT_UNBLOCK",
  "AUDIT_READ",
  "SEAT_BLOCK",
  "PAYMENT_REQUERY",
  "REFUND_REQUEST",
  "REFUND_VERIFY",
  "REFUND_WITHDRAW",
  "REVIEW_GENERAL",
  "OUTBOX_RETRY",
]);
const SUPER: ReadonlySet<Capability> = new Set<Capability>([
  "REVIEW_WITH_EVIDENCE",
  "ADMIN_MANAGE",
  "REFUND_RECORD",
  "REFUND_APPROVE",
  "REFUND_EXECUTE",
  "SALES_CONTROL",
  "CATALOG_EDIT",
  "PII_REVEAL",
]);

export function can(role: AdminRole | null | undefined, capability: Capability): boolean {
  if (role !== "STAFF" && role !== "SUPER_ADMIN") return false;
  return STAFF.has(capability) || (role === "SUPER_ADMIN" && SUPER.has(capability));
}

export const ROLE_LABEL: Record<AdminRole, string> = { STAFF: "운영 담당자", SUPER_ADMIN: "최고 관리자" };

/**
 * 서버가 MFA 인증 세션(mfa_verified_at)을 추가로 요구하는 작업.
 * 비밀번호만으로 로그인한 로컬 개발 세션에서는 서버가 401을 돌려준다.
 */
export const MFA_SESSION_FEATURES = ["모니터링 조회", "환불 접수·미사용 확인", "개인정보 원문 열람", "관리자 계정 제어"] as const;
