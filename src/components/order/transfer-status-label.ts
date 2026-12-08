import type { OrderListItem } from "@/server/orders/order-list-types";

export function transferStatusLabel(order: Pick<OrderListItem, "status" | "transferPhase">) {
  switch (order.status) {
    case "PAID": return "예매 확정";
    case "EXPIRED": return "예매 기한 만료";
    case "CANCELED": return "예매 취소";
    case "REFUNDED": return "환불 완료";
    case "PENDING":
      switch (order.transferPhase) {
        case "DEPOSIT_OPEN": return "입금 대기";
        case "REPORT_ONLY": return "입금 종료 · 신고 가능";
        case "REPORTED": return "입금 확인 중";
        case "RELEASE_DUE": return "예매 기한 만료";
      }
  }
  return "운영팀 확인 필요";
}
