/**
 * 예매 상태 읽기 모델(운영자용 이름 하나 + 예외 안내). 서버 상태 머신은 바꾸지 않고, 주문·결제·티켓·환불·검토 사안을 조합해 표현만 정한다.
 *
 * 서버 주문 상태(DATABASE.md §주문 상태, prisma CHECK):
 *   PENDING | PAYMENT_CONFIRMING | PAYMENT_UNKNOWN | REVIEW_REQUIRED | UNFULFILLED | PAID | CANCELED | EXPIRED | REFUNDED
 * - 결제 실패는 주문 상태가 아니다: 결제 시도가 FAILED여도 주문은 PENDING에 머물며(재시도 가능) 점유가 끝나면 EXPIRED.
 * - CANCELED = 결제 확인 전 고객 취소(환불 취소가 아님). REFUNDED = 모든 좌석(및 초과 결제) 환불 완료.
 * 목록에 없는 값은 정상처럼 보이지 않도록 UNKNOWN(알 수 없는 상태)으로 둔다.
 */
import type { BookingStateKey } from "../api/ops";

interface ItemLike { id: string; ticketStatus: string | null }
interface RefundLike { status: string; itemIds?: string[] }
interface PaymentLike { status: string; role?: string | null; createdAt?: string }
export interface BookingContext {
  /** 생성 순서대로의 결제 시도 */
  payments?: PaymentLike[];
  /** 이 예매에 연결된 미해결 검토 사안 종류 */
  openCases?: string[];
}

export const SERVER_ORDER_STATUSES = ["PENDING", "PAYMENT_CONFIRMING", "PAYMENT_UNKNOWN", "REVIEW_REQUIRED", "UNFULFILLED", "PAID", "CANCELED", "EXPIRED", "REFUNDED"] as const;

export const BOOKING_STATE_LABEL: Record<BookingStateKey, string> = {
  CONFIRMED: "예매 완료",
  PAYMENT_PENDING: "결제 대기",
  PAYMENT_FAILED: "결제 실패",
  PAYMENT_CONFIRMING: "결제 확인 중",
  PAYMENT_UNKNOWN: "결제 결과 미확정",
  NEEDS_REVIEW: "별도 검토 필요",
  APPROVED_NOT_ISSUED: "결제 완료 후 티켓 발급 실패",
  UNFULFILLED: "발권 불가 종료",
  EXPIRED: "예매 시간 만료",
  ORDER_CANCELED: "결제 전 취소",
  REFUND_REQUESTED: "환불 요청",
  REFUND_PROCESSING: "환불 결과 확인 중",
  REFUND_FAILED: "환불 실패",
  PARTIAL_CANCELED: "부분 취소",
  CANCELED: "취소 완료",
  UNKNOWN: "알 수 없는 상태",
};

/** 빨강 = 운영자 개입 필요, 주황 = 처리 대기, 파랑 = 자동 진행 중, 회색 = 종료·정상 대기 */
export const BOOKING_STATE_TONE: Record<BookingStateKey, "green" | "amber" | "red" | "blue" | "gray"> = {
  CONFIRMED: "green",
  PAYMENT_PENDING: "gray",
  PAYMENT_FAILED: "gray",
  PAYMENT_CONFIRMING: "blue",
  PAYMENT_UNKNOWN: "blue",
  NEEDS_REVIEW: "red",
  APPROVED_NOT_ISSUED: "red",
  UNFULFILLED: "gray",
  EXPIRED: "gray",
  ORDER_CANCELED: "gray",
  REFUND_REQUESTED: "amber",
  REFUND_PROCESSING: "blue",
  REFUND_FAILED: "red",
  PARTIAL_CANCELED: "amber",
  CANCELED: "gray",
  UNKNOWN: "red",
};

export function bookingState(orderStatus: string, items: ItemLike[], refunds: RefundLike[], ctx: BookingContext = {}): BookingStateKey {
  switch (orderStatus) {
    case "PAID":
    case "REFUNDED": {
      // 환불 진행 상태가 남아 있으면 그것을 먼저 보인다(실패 > 요청 > 결과 확인 중).
      if (refunds.some((r) => r.status === "FAILED")) return "REFUND_FAILED";
      if (refunds.some((r) => r.status === "REQUESTED")) return "REFUND_REQUESTED";
      if (refunds.some((r) => r.status === "VERIFYING")) return "REFUND_PROCESSING";
      if (orderStatus === "REFUNDED") return "CANCELED";
      const voided = items.filter((i) => i.ticketStatus === "VOID").length;
      if (items.length > 0 && voided === items.length) return "CANCELED";
      if (voided > 0) return "PARTIAL_CANCELED";
      return "CONFIRMED";
    }
    case "PENDING": {
      const last = ctx.payments?.at(-1);
      return last?.status === "FAILED" ? "PAYMENT_FAILED" : "PAYMENT_PENDING";
    }
    case "PAYMENT_CONFIRMING":
      return "PAYMENT_CONFIRMING";
    case "PAYMENT_UNKNOWN":
      return "PAYMENT_UNKNOWN";
    case "REVIEW_REQUIRED":
      return ctx.openCases?.includes("UNFULFILLABLE_APPROVAL") ? "APPROVED_NOT_ISSUED" : "NEEDS_REVIEW";
    case "UNFULFILLED":
      return "UNFULFILLED";
    case "CANCELED":
      return "ORDER_CANCELED";
    case "EXPIRED":
      return "EXPIRED";
    default:
      return "UNKNOWN";
  }
}

/* ───────── 예외 안내(R34): 무엇이 · 결제/발권 현재 · 다음 행동 ───────── */
export type GuideAction = "REFUND_PROCESS" | "REFUND_VERIFY" | "REFUND_RETRY" | "EXCESS_RETURN" | "OPEN_CASES" | "OPEN_PAYMENTS" | "OPEN_SYSTEM";
export interface BookingGuide {
  tone: "red" | "amber" | "blue";
  /** 무엇이 발생했는지 */
  what: string;
  /** 고객 결제·발권 현재 상태 */
  now: string;
  /** 운영자 다음 행동(자동 진행 중이면 기다림을 명시) */
  next: string;
  /** 운영자 개입이 필요한가(false = 자동 처리 대기) */
  operator: boolean;
  actions: GuideAction[];
}

const CASE_CAUSE: Record<string, string> = {
  AMOUNT_MISMATCH: "실제 결제 금액이 주문 금액과 다릅니다",
  DISALLOWED_METHOD: "허용하지 않은 결제 수단으로 승인됐습니다",
  MERCHANT_ID_MISMATCH: "다른 가맹점 ID로 승인됐습니다",
  APPROVAL_EVIDENCE_INCOMPLETE: "승인 증빙이 불완전합니다",
  UNFULFILLABLE_APPROVAL: "좌석 점유가 끝난 뒤 결제가 승인됐습니다",
};

/**
 * 정상 진행(예매 완료·결제 대기·결제 확인 중·종료 상태)에는 안내를 만들지 않는다(null).
 * 결제 결과 미확정에서는 재결제·환불을 유도하지 않는다.
 */
export function bookingGuide(input: { state: BookingStateKey; flags: string[]; openCases: string[]; hasRefundVerifyCase?: boolean }): BookingGuide | null {
  const { state, flags, openCases } = input;
  const cause = openCases.map((c) => CASE_CAUSE[c]).find(Boolean);
  switch (state) {
    case "PAYMENT_UNKNOWN": {
      const long = flags.includes("PAYMENT_UNKNOWN_PROLONGED");
      return {
        tone: long ? "amber" : "blue",
        what: "결제창은 끝났지만 결제 결과를 아직 확정하지 못했습니다.",
        now: "좌석은 이 고객을 위해 보호 중이며 티켓은 발권되지 않았습니다. 결제가 실제로 됐는지는 아직 모릅니다.",
        next: long
          ? "자동 확인이 30분 이상 결론을 내지 못했습니다. 확인 필요 사안에서 ‘결제 상태 다시 확인’을 실행하고, 확인될 때까지 고객에게 재결제나 환불을 안내하지 마세요."
          : "시스템이 결제 상태를 자동으로 다시 확인하는 중입니다. 조치하지 말고 기다리세요. 고객에게 재결제나 환불을 안내하지 마세요.",
        operator: long,
        actions: long ? ["OPEN_PAYMENTS", "OPEN_CASES"] : [],
      };
    }
    case "NEEDS_REVIEW":
      return {
        tone: "red",
        what: `${cause ?? "결제는 승인됐지만 자동으로 예매를 확정할 수 없습니다"}. 자동 확정이 멈췄습니다.`,
        now: "결제는 승인됐고 티켓은 발권되지 않았습니다. 좌석은 보호 중입니다.",
        next: "확인 필요 사안에서 원인을 확인하고 처리 방법(좌석 해제 후 환불 등)을 결정하세요. 결제가 모두 종료된 뒤에만 좌석 해제가 가능합니다.",
        operator: true,
        actions: ["OPEN_CASES", "OPEN_PAYMENTS"],
      };
    case "APPROVED_NOT_ISSUED":
      return {
        tone: "red",
        what: "좌석 점유 시간이 끝난 뒤 결제가 승인돼 발권하지 못했습니다.",
        now: "고객은 결제됐지만 티켓이 없습니다. 좌석은 이미 다른 고객에게 판매됐을 수 있습니다.",
        next: "확인 필요 사안에서 좌석 해제(발권 불가 확정)를 처리한 뒤 실제 결제 금액 전액을 환불하세요. 고객에게 연락해 상황을 안내하세요.",
        operator: true,
        actions: ["OPEN_CASES"],
      };
    case "UNFULFILLED":
      return flags.includes("EXCESS_PAYMENT")
        ? {
            tone: "red",
            what: "발권 불가로 종료됐지만 결제된 금액이 아직 환불되지 않았습니다.",
            now: "티켓 없음 · 실제 결제 금액의 일부 또는 전부가 아직 환불되지 않았습니다.",
            next: "남은 결제 금액을 환불하세요.",
            operator: true,
            actions: ["EXCESS_RETURN"],
          }
        : null;
    case "REFUND_REQUESTED":
      return {
        tone: "amber",
        what: "환불 요청이 접수돼 처리를 기다리고 있습니다.",
        now: "티켓은 아직 유효하며 결제는 취소되지 않았습니다.",
        next: "요청 좌석·금액·사유를 확인하고 환불을 처리하세요. 같은 좌석에 새 환불을 만들지 마세요.",
        operator: true,
        actions: ["REFUND_PROCESS"],
      };
    case "REFUND_PROCESSING":
      return {
        tone: input.hasRefundVerifyCase ? "amber" : "blue",
        what: "결제 취소를 요청했고 환불 상태를 확인하는 중입니다.",
        now: "환불 결과가 아직 확정되지 않았습니다. 티켓은 무효 처리 전입니다.",
        next: input.hasRefundVerifyCase
          ? "결과 확인이 지연되고 있습니다. ‘환불 상태 확인’을 실행하세요. 결과 확인 전에는 환불을 다시 실행하지 마세요(이중 환불 위험)."
          : "자동 재확인 중입니다. 결과 확인 전에는 환불을 다시 실행하지 마세요(이중 환불 위험).",
        operator: !!input.hasRefundVerifyCase,
        actions: ["REFUND_VERIFY"],
      };
    case "REFUND_FAILED":
      return {
        tone: "red",
        what: "결제사가 환불을 거절했습니다(실패 확정).",
        now: "고객에게 돈이 돌아가지 않았고 티켓은 유효합니다.",
        next: "실패 사유를 확인한 뒤 같은 환불 건을 다시 처리하세요. 새 환불을 만들지 마세요.",
        operator: true,
        actions: ["REFUND_RETRY"],
      };
    case "UNKNOWN":
      return {
        tone: "red",
        what: "콘솔이 모르는 예매 상태입니다.",
        now: "결제·발권 상태를 이 화면만으로는 판단할 수 없습니다.",
        next: "결제 화면과 서비스 상태를 확인하고 개발 담당자에게 예매번호를 전달하세요.",
        operator: true,
        actions: ["OPEN_PAYMENTS", "OPEN_SYSTEM"],
      };
    default:
      // 정상 진행·종료 상태는 안내 없음. 단, 정상 예매에 남은 중복 결제는 별도 경고(상세 화면)로 보인다.
      return null;
  }
}

/**
 * R42 예매 관리 빠른 탭. 대시보드 ‘처리 필요 업무’와 같은 판정을 쓴다(건수 일치).
 * - 처리 필요: 운영자가 직접 처리해야 하는 예매(환불 요청·실패, 결제 후 티켓 미발급, 별도 검토, 결제 확인 지연, 중복·초과 결제). 정상 결제 대기·자동 확인 중은 제외.
 * - 예매 완료: 유효 티켓이 있고 처리할 일이 없는 예매(부분 취소 포함 — 남은 좌석이 유효).
 * - 취소 완료: 전액 환불·결제 전 취소(유효 티켓 없음, 처리할 일 없음).
 * - 나머지(결제 대기·확인 중·환불 상태 확인 중·만료·발권 불가 종료)는 ‘전체’와 상세 상태 필터로 조회.
 * 한 예매는 한 탭에만 속한다(여러 문제가 있어도 중복 표시 없음). 처리 필요가 우선.
 */
export const QUICK_TABS = ["confirmed", "action", "canceled"] as const;
export type QuickTab = (typeof QUICK_TABS)[number];
export const QUICK_TAB_LABEL: Record<QuickTab | "all", string> = { all: "전체", confirmed: "예매 완료", action: "처리 필요", canceled: "취소 완료" };
const ACTION_STATES: BookingStateKey[] = ["REFUND_REQUESTED", "REFUND_FAILED", "APPROVED_NOT_ISSUED", "NEEDS_REVIEW", "UNKNOWN"];
const ACTION_FLAGS = ["PAYMENT_UNKNOWN_PROLONGED", "EXCESS_PAYMENT", "REFUND_FAILED"];

export function needsAction(state: BookingStateKey, flags: readonly string[]): boolean {
  return ACTION_STATES.includes(state) || flags.some((f) => ACTION_FLAGS.includes(f));
}

export function quickTabOf(state: BookingStateKey, flags: readonly string[]): QuickTab | null {
  if (needsAction(state, flags)) return "action";
  if (state === "CONFIRMED" || state === "PARTIAL_CANCELED") return "confirmed";
  if (state === "CANCELED" || state === "ORDER_CANCELED") return "canceled";
  return null;
}

/** 이 탭에서 나올 수 있는 상세 상태(탭과 상세 상태가 충돌해 이유 없이 빈 결과가 나오지 않도록 선택지를 좁힌다). */
export function statesForTab(tab: QuickTab | null, all: readonly BookingStateKey[]): BookingStateKey[] {
  if (!tab) return [...all];
  if (tab === "confirmed") return ["CONFIRMED", "PARTIAL_CANCELED"];
  if (tab === "canceled") return ["CANCELED", "ORDER_CANCELED"];
  return all.filter((s) => ACTION_STATES.includes(s) || ["CONFIRMED", "PARTIAL_CANCELED", "PAYMENT_UNKNOWN", "REFUND_PROCESSING"].includes(s));
}
