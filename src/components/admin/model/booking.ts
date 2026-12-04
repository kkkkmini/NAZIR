/**
 * 예매 상태(운영자용 한 가지 이름) 매핑. 주문·티켓·환불 상태를 조합해 화면에 보일 상태 하나를 정한다.
 * 모르는 상태는 정상으로 보이지 않도록 UNKNOWN(확인 필요)으로 둔다.
 */
import type { BookingStateKey } from "../api/ops";

interface ItemLike { id: string; ticketStatus: string | null }
interface RefundLike { status: string; itemIds?: string[] }

export const BOOKING_STATE_LABEL: Record<BookingStateKey, string> = {
  CONFIRMED: "예매 완료",
  PAYMENT_PENDING: "결제 대기",
  PAYMENT_CHECK: "결제 확인 필요",
  REFUND_REQUESTED: "환불 요청",
  REFUND_PROCESSING: "환불 처리 중",
  PARTIAL_CANCELED: "부분 취소",
  CANCELED: "취소 완료",
  PAYMENT_FAILED: "결제 실패",
  EXPIRED: "시간 만료",
  NEEDS_REVIEW: "확인 필요",
  UNKNOWN: "상태 확인 필요",
};

export const BOOKING_STATE_TONE: Record<BookingStateKey, "green" | "amber" | "red" | "blue" | "gray"> = {
  CONFIRMED: "green",
  PAYMENT_PENDING: "gray",
  PAYMENT_CHECK: "red",
  REFUND_REQUESTED: "amber",
  REFUND_PROCESSING: "blue",
  PARTIAL_CANCELED: "amber",
  CANCELED: "gray",
  PAYMENT_FAILED: "gray",
  EXPIRED: "gray",
  NEEDS_REVIEW: "red",
  UNKNOWN: "red",
};

export function bookingState(orderStatus: string, items: ItemLike[], refunds: RefundLike[]): BookingStateKey {
  switch (orderStatus) {
    case "PAID": {
      if (refunds.some((r) => r.status === "REQUESTED")) return "REFUND_REQUESTED";
      if (refunds.some((r) => r.status === "VERIFYING" || r.status === "FAILED")) return "REFUND_PROCESSING";
      const voided = items.filter((i) => i.ticketStatus === "VOID").length;
      if (items.length > 0 && voided === items.length) return "CANCELED";
      if (voided > 0) return "PARTIAL_CANCELED";
      return "CONFIRMED";
    }
    case "PENDING_PAYMENT":
    case "HOLD":
    case "CREATED":
      return "PAYMENT_PENDING";
    case "PAYMENT_CONFIRMING":
    case "PAYMENT_UNKNOWN":
    case "UNFULFILLED":
      return "PAYMENT_CHECK";
    case "REVIEW_REQUIRED":
      return "NEEDS_REVIEW";
    case "CANCELED":
    case "REFUNDED":
      return "CANCELED";
    case "PAYMENT_FAILED":
    case "FAILED":
      return "PAYMENT_FAILED";
    case "EXPIRED":
      return "EXPIRED";
    default:
      return "UNKNOWN";
  }
}
