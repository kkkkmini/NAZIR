/** 상태·코드의 한국어 표시명과 배지 색. 서버 값이 목록에 없으면 원문 코드를 그대로 보여준다(추정 금지). */

export type Tone = "gray" | "blue" | "green" | "amber" | "red" | "purple";
export interface LabelDef {
  label: string;
  tone: Tone;
}

export const ORDER_STATUS: Record<string, LabelDef> = {
  PENDING: { label: "결제 대기", tone: "blue" },
  PAYMENT_CONFIRMING: { label: "결제 확인 중", tone: "blue" },
  PAYMENT_UNKNOWN: { label: "결제 결과 미확인", tone: "amber" },
  REVIEW_REQUIRED: { label: "확인 필요", tone: "red" },
  UNFULFILLED: { label: "발권 불가 종료", tone: "gray" },
  PAID: { label: "결제 완료", tone: "green" },
  CANCELED: { label: "취소", tone: "gray" },
  EXPIRED: { label: "점유 만료", tone: "gray" },
  REFUNDED: { label: "전액 환불", tone: "purple" },
};

export const PAYMENT_STATUS: Record<string, LabelDef> = {
  READY: { label: "결제 준비", tone: "gray" },
  CONFIRMING: { label: "승인 확인 중", tone: "blue" },
  UNKNOWN: { label: "결과 미확인", tone: "amber" },
  SUCCEEDED: { label: "승인", tone: "green" },
  FAILED: { label: "실패", tone: "red" },
  CANCELED: { label: "취소", tone: "gray" },
};

export const PAYMENT_ROLE: Record<string, LabelDef> = {
  PRIMARY: { label: "주 결제", tone: "gray" },
  EXCESS: { label: "초과 결제", tone: "amber" },
};

export const PAYMENT_METHOD: Record<string, string> = { CARD: "카드", EASY_PAY: "간편결제", OTHER: "기타" };

export const REFUND_STATUS: Record<string, LabelDef> = {
  REQUESTED: { label: "요청됨", tone: "blue" },
  VERIFYING: { label: "환불 상태 확인 중", tone: "amber" },
  COMPLETED: { label: "환불 완료", tone: "green" },
  FAILED: { label: "환불 실패", tone: "red" },
  WITHDRAWN: { label: "철회", tone: "gray" },
};

export const REFUND_TYPE: Record<string, string> = { SEAT: "좌석 환불", PAYMENT_EXCESS: "중복·초과 결제 환불" };

export const CASE_STATUS: Record<string, LabelDef> = {
  OPEN: { label: "미처리", tone: "red" },
  IN_PROGRESS: { label: "처리 중", tone: "amber" },
  RESOLVED: { label: "종료", tone: "gray" },
};

export const CASE_SEVERITY: Record<string, LabelDef> = {
  INFO: { label: "정보", tone: "gray" },
  WARN: { label: "주의", tone: "amber" },
  CRITICAL: { label: "긴급", tone: "red" },
};

export const CASE_TYPE: Record<string, string> = {
  PAYMENT_UNKNOWN_PROLONGED: "결제 결과 미확인 장기화",
  EXCESS_PAYMENT: "초과 결제",
  AMOUNT_MISMATCH: "결제 금액 불일치",
  DISALLOWED_METHOD: "허용되지 않은 결제수단",
  UNFULFILLABLE_APPROVAL: "발권 불가 승인",
  REFUND_VERIFICATION_PENDING: "환불 검증 대기",
  REFUND_UNRECORDED: "기록되지 않은 환불",
  REFUND_MISMATCH: "환불 불일치",
  WEBHOOK_UNMATCHED: "웹훅 대상 없음",
  WEBHOOK_FAILED: "웹훅 처리 실패",
  QUOTA_MISMATCH: "구매 한도 불일치",
  SEAT_OWNERSHIP_MISMATCH: "좌석 소유 불일치",
  OUTBOX_DEAD: "연동 전송 실패",
  APPROVAL_EVIDENCE_INCOMPLETE: "승인 증빙 불완전",
  MERCHANT_ID_MISMATCH: "가맹점 ID 불일치",
};

export const SEAT_STATUS: Record<string, LabelDef> = {
  AVAILABLE: { label: "판매 가능", tone: "green" },
  HELD: { label: "임시 점유", tone: "amber" },
  SOLD: { label: "판매 완료", tone: "gray" },
  BLOCKED: { label: "판매 차단", tone: "red" },
  RESERVE: { label: "예비 사석", tone: "purple" },
  INVITATION: { label: "초청석", tone: "gray" },
};

export const SALES_STATUS: Record<string, LabelDef> = {
  ON_SALE: { label: "판매 중", tone: "green" },
  PAUSED: { label: "판매 일시 중지", tone: "amber" },
  CLOSED: { label: "판매 종료", tone: "gray" },
  CANCELED: { label: "회차 취소", tone: "red" },
  // 공개 카탈로그 계산 상태
  TEMPORARILY_UNAVAILABLE: { label: "일시 판매 불가", tone: "amber" },
  SOLD_OUT: { label: "매진", tone: "gray" },
  UPCOMING: { label: "판매 예정", tone: "blue" },
  UNAVAILABLE: { label: "판매 불가", tone: "gray" },
  PREPARING: { label: "준비 중", tone: "gray" },
};

export const TICKET_STATUS: Record<string, LabelDef> = {
  ISSUED: { label: "발권", tone: "green" },
  USED: { label: "사용", tone: "gray" },
  VOID: { label: "무효", tone: "red" },
};

export const HOLD_STATUS: Record<string, string> = {
  ACTIVE: "점유 중",
  CONFIRMING: "결제 확인 중",
  CONVERTED: "판매 전환",
  RELEASED: "해제",
  EXPIRED: "만료",
};

export const LOG_SOURCE: Record<string, string> = {
  API: "고객 요청",
  RETURN: "결제창 복귀",
  WEBHOOK: "웹훅",
  PG_REQUERY: "결제 상태 다시 확인",
  EXPIRY_JOB: "만료 작업",
  ADMIN: "관리자",
  SYSTEM: "시스템",
};

export const PII_REASON: Record<string, string> = {
  CUSTOMER_CONTACT: "고객 연락",
  BOOKING_VERIFICATION: "예매자 확인",
  REFUND_SUPPORT: "환불 처리 지원",
};

export const ACCOUNT_REASON: Record<string, string> = {
  STAFF_DEPARTURE: "담당자 퇴사·이동",
  SECURITY_INCIDENT: "보안 사고 대응",
  ACCESS_REVIEW: "권한 정기 점검",
};

export const INTAKE_CHANNEL: Record<string, string> = { KAKAO_CHANNEL: "카카오톡 채널", EMAIL: "이메일" };
export const INTAKE_PHYSICAL_LABEL: Record<string, string> = {
  NOT_COLLECTED_CONFIRMED: "종이 티켓 미수령 확인(발권 대장 대조)",
  RECOVERED_AND_INVALIDATED: "수령한 종이 티켓 회수·무효 처리 완료",
};

export const AUDIT_ACTION: Record<string, string> = {
  ORDER_CONTACT_SEARCH: "예매자 검색",
  MANUAL_SALES_CONTROL:"회차 판매 상태 변경",
  BANK_RECEIPT_RECORDED:"입금 증빙 기록",
  BANK_RECEIPT_APPROVED:"입금 확인·발권",
  MANUAL_RECEIPT_ATTESTED:"관리자 입금 확인·발권",
  BANK_RECEIPT_REVIEW_REQUIRED:"입금 예외 기록",
  BANK_RECEIPT_RETURN_CONFLICT:"반환 중인 입금 재사용 차단",
  BANK_EXCEPTION_RETURN_CLAIMED:"예외 입금 반환 시작",
  BANK_EXCEPTION_RETURN_VERIFIED:"예외 입금 반환 완료",
  MANUAL_TRANSFER_REQUEST_RECEIVED:"취소·환불 접수",
  MANUAL_TRANSFER_EXPIRED:"미입금 만료 처리",
  MANUAL_TRANSFER_UNPAID_CANCELED:"미입금 주문 취소",
  MANUAL_TRANSFER_EXCEPTION_CLOSED:"입금 예외 주문 종료",
  MANUAL_TRANSFER_REPORT_REJECTED:"미입금 확인 종료",
  MANUAL_REFUND_CLAIMED:"계좌이체 환불 시작",
  MANUAL_REFUND_OUTGOING_VERIFIED:"계좌이체 환불 증빙 확인",
  ADMIN_CREATE: "관리자 추가",
  ADMIN_UPDATE: "관리자 정보 변경",
  ADMIN_LOGIN: "로그인",
  ADMIN_LOGOUT: "로그아웃",
  ADMIN_MFA_ENROLL: "MFA 등록",
  ADMIN_MFA_ROTATE: "MFA 교체",
  ADMIN_DEACTIVATE: "계정 비활성화",
  ADMIN_ACTIVATE: "계정 활성화",
  ADMIN_DELETE: "계정 삭제",
  ADMIN_REVOKE_SESSIONS: "세션 전체 폐기",
  ADMIN_TEST_BOOTSTRAP: "초기 테스트 관리자 생성",
  SEAT_BLOCK: "좌석 차단",
  SEAT_UNBLOCK: "좌석 차단 해제",
  REFUND_REQUEST: "환불 요청 기록",
  SEAT_REFUND_INTAKE: "환불 접수·미사용 확인",
  REFUND_APPROVE: "환불 승인",
  REFUND_PG_EXECUTED: "결제 취소 기록",
  REFUND_SELECT_CANCEL: "취소 거래 선택",
  REFUND_WITHDRAW: "환불 요청 철회",
  PII_REVEAL: "개인정보 원문 열람",
  ACKNOWLEDGE: "정보성 사안 확인 종료",
  PAYMENT_REQUERY: "결제 상태 다시 확인",
  OUTBOX_RETRY: "연동 재전송",
  SEAT_MOVE: "좌석 이동",
  REFUND_COMPLETE: "환불 완료",
  RESERVE_RELEASE: "예비 사석 개방",
};

export const OUTBOX_FAILURE: Record<string, string> = {
  INVALID_OUTBOX_EVENT: "이벤트 형식 오류(개발 확인 필요)",
  MIRROR_WRITE_FAILED: "Sheets 기록 실패",
  LEASE_ATTEMPTS_EXHAUSTED: "전송 시도 한도 소진",
};

/** 서버 details.reason 코드 → 운영자 안내 문구. */
export const REASON_TEXT: Record<string, string> = {
  // 좌석
  SOLD: "판매된 좌석이라 변경할 수 없습니다.",
  LIVE_HOLD: "예매 진행 중(점유) 좌석이라 변경할 수 없습니다. 점유가 끝난 뒤 다시 시도하세요.",
  CONCURRENT_CHANGE: "다른 작업과 동시에 변경되었습니다. 좌석 상태를 다시 조회하세요.",
  BLOCKED: "이미 차단된 좌석입니다.",
  AVAILABLE: "이미 판매 가능 상태입니다.",
  // 환불 요청
  PAYMENT_NOT_ELIGIBLE: "선택한 결제는 이 환불 유형에 사용할 수 없습니다(승인 완료·결제 역할 확인).",
  LEDGER_MISMATCH: "결제의 환불 누적액이 기록과 일치하지 않습니다. 개발 확인이 필요합니다.",
  AMOUNT_EXCEEDS_AVAILABLE: "환불 가능 금액을 초과합니다(완료·진행 중 환불 포함).",
  ORDER_NOT_PAID: "결제 완료 주문만 좌석 환불을 요청할 수 있습니다.",
  ITEM_NOT_IN_ORDER: "주문에 없는 좌석이 포함되어 있습니다.",
  ITEM_ALREADY_REFUNDING: "이미 환불 요청·진행·완료된 좌석이 포함되어 있습니다.",
  SEAT_AMOUNT_MUST_EQUAL_PRICE: "Phase 1 정책상 좌석 환불은 좌석 가격 전액만 가능합니다.",
  SEAT_NOT_ELIGIBLE: "발권 상태가 아니거나 판매 상태가 맞지 않는 좌석입니다(사용·무효 티켓 제외).",
  // 접수 확인
  RECEIPT_TIME_NOT_ELIGIBLE: "접수 시각이 결제 이후·공연 시작 전·현재 이전이어야 합니다.",
  TICKET_NOT_ELIGIBLE: "환불 대상 티켓이 미사용 발권 상태가 아닙니다.",
  REFUND_NOT_REQUESTED: "요청(REQUESTED) 상태의 좌석 환불만 접수 확인을 기록할 수 있습니다.",
  INTAKE_ALREADY_RECORDED: "이미 다른 내용으로 접수 확인이 기록되었습니다. 수정하려면 철회 후 다시 요청하세요.",
  DUPLICATE_INTAKE: "접수 기록이 중복되어 있습니다. 개발 확인이 필요합니다.",
  INTAKE_REQUIRED: "좌석 환불은 접수·미사용 확인을 먼저 기록해야 합니다.",
  // 검증
  PROVIDER_UNAVAILABLE: "결제사 조회가 연결되지 않아 환불 상태를 확인할 수 없습니다. 환불은 ‘환불 상태 확인 중’으로 유지됩니다.",
  PAYMENT_IDENTITY_MISMATCH: "결제사 조회 결과의 결제 정보가 일치하지 않습니다.",
  INVALID_EVIDENCE: "결제사 조회 결과를 신뢰할 수 없습니다.",
  SELECTED_CANCEL_NOT_VERIFIED: "선택한 취소 거래가 검증되지 않았습니다.",
  NO_VERIFIED_CANDIDATE: "금액이 일치하는 검증된 취소 거래가 없습니다.",
  REFUND_NOT_VERIFYING: "서버 검증 조건이 충족되지 않았습니다(검증 중 상태, 결제 취소 기록, 결제사 결제 키가 모두 필요). 결제 상세를 확인하세요.",
  SELECTION_ALREADY_RECORDED: "이미 다른 취소 거래가 선택되어 있습니다.",
  SEAT_REFUND_NOT_READY: "좌석 환불의 최종 정산 연결이 아직 비활성화되어 있습니다. 환불은 검증 중 상태로 유지됩니다.",
  EXCESS_REFUND_NOT_READY: "초과 결제 환불의 최종 정산 조건(결제 취소 기록·취소 거래 번호 등)이 아직 충족되지 않았습니다. 검증 중 상태로 유지됩니다.",
};

/** 오류 코드별 기본 안내(서버 message가 있으면 함께 보여준다). */
export const ERROR_TEXT: Record<string, string> = {
  ADMIN_AUTH_REQUIRED: "로그인이 필요합니다.",
  ADMIN_AUTH_UNAVAILABLE: "이 환경에서는 관리자 기능이 비활성화되어 있습니다.",
  ADMIN_PERMISSION_DENIED: "이 작업을 수행할 권한이 없습니다.",
  MFA_SESSION_REQUIRED: "MFA 인증으로 로그인한 세션에서만 사용할 수 있습니다. MFA 등록 후 다시 로그인하세요.",
  CSRF_REJECTED: "요청을 확인할 수 없습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.",
  VALIDATION_FAILED: "입력값이 올바르지 않습니다.",
  NOT_FOUND: "대상을 찾을 수 없습니다.",
  INVALID_STATE_TRANSITION: "현재 상태에서는 처리할 수 없습니다.",
  REFUND_NOT_ELIGIBLE: "환불 가능 조건을 충족하지 않습니다.",
  RATE_LIMITED: "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.",
  RATE_LIMIT_UNAVAILABLE: "일시적으로 처리할 수 없습니다. 잠시 후 다시 시도해 주세요.",
  DATABASE_BUSY: "서버가 바쁩니다. 잠시 후 다시 시도해 주세요.",
  PROVIDER_UNAVAILABLE: "외부 연동이 아직 연결되지 않았거나 이 환경에서 비활성화되어 있습니다.",
  IDEMPOTENCY_KEY_REUSED: "같은 요청 키로 다른 내용이 제출되었습니다. 화면을 새로고침하세요.",
  REQUEST_IN_PROGRESS: "같은 요청이 처리 중입니다. 잠시 후 결과를 다시 조회하세요.",
  NETWORK_ERROR: "네트워크 연결을 확인한 뒤 다시 시도해 주세요.",
  INTERNAL_ERROR: "서버에 일시적인 문제가 있습니다. 잠시 후 다시 시도하고, 계속되면 개발팀에 알려 주세요.",
  INVALID_RESPONSE: "서버 응답을 확인하지 못했습니다. 화면을 새로고침해 결과를 확인하세요.",
  UNKNOWN_ERROR: "요청을 처리하지 못했습니다. 화면을 새로고침한 뒤 다시 시도해 주세요.",
  DEMO_UNSUPPORTED: "데모 환경에서는 체험할 수 없는 기능입니다. 실제 관리자 콘솔에서만 동작합니다.",
};

export function labelOf(map: Record<string, LabelDef>, value: string | null | undefined): LabelDef {
  if (!value) return { label: "—", tone: "gray" };
  return map[value] ?? { label: value, tone: "gray" };
}

export function textOf(map: Record<string, string>, value: string | null | undefined): string {
  if (!value) return "—";
  return map[value] ?? value;
}
