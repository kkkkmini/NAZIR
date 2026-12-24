import type { OrderStatus, PaymentStatus } from "./order-types";

/**
 * A4-2 내 예매 목록 항목 — GET /orders 항목의 제안 계약(사용자 승인 2026-11-22, Step 7에 제안).
 * 문서(API §4.10)에는 아직 항목 필드가 정해져 있지 않다. 실제 API가 생기면 이 형태로 매핑한다.
 * canPay·canCancel은 서버가 세션 목적(BOOKING/LOOKUP)과 주문 상태로 계산한 값이며, 화면은 판단하지 않는다.
 */
export type OrderListItem = {
  orderId: string;
  status: OrderStatus;
  paymentMode?: "MANUAL_TRANSFER";
  depositDueAt?: string;
  transferPhase?: "DEPOSIT_OPEN" | "REPORT_ONLY" | "RELEASE_DUE" | "REPORTED" | "CLOSED";
  show: { title: string };
  session: { id: string; startsAt: string };
  items: { seatId: string; label: string; price: number; seatKey?: string; ticketNumber?: string | null; ticketStatus?: string | null; refundStatus?: string | null }[];
  /** 실제 주문(Step 7): 예매 번호·공연장 */
  orderNumber?: string;
  venueName?: string;
  totalAmount: number;
  /** PENDING일 때만 값이 있다(서버가 정한 점유 만료 시각, 연장 없음). */
  holdExpiresAt: string | null;
  createdAt: string;
  canPay: boolean;
  canCancel: boolean;
};

export type OrderListView = {
  items: OrderListItem[];
  serverNow: string;
  /** 인증 상태 표시용(IA §4.3). 실제로는 GET /identity-session 응답. */
  viewer: { purpose: "BOOKING" | "LOOKUP"; displayName: string | null };
  /** 다음 페이지가 있는가(GET /orders hasMore). */
  hasMore?: boolean;
  page?: number;
};

/** not-ready: 세션·주문 목록 API가 없어 목록을 보여 줄 수 없음(운영). dev-sample: [DEV] 고정 샘플. */
export type OrderListResult =
  | { kind: "not-ready" }
  /** 유효한 예매·조회 인증 세션이 없다(A4-1로). */
  | { kind: "identity-required" }
  | ({ kind: "dev-sample" } & OrderListView)
  | ({ kind: "live" } & OrderListView);

/**
 * A4-3 예매 상세 — GET /orders/{orderId}(·/confirmation)의 제안 계약(사용자 승인 2026-11-24, 확정 아님).
 * 목록 항목에 다음을 더한다. customer·payment는 PAID일 때만 서버가 채우고 그 외에는 null이다(개인정보 최소화).
 * 가리기(이름 가운데 글자, 휴대전화 뒤 4자리만)는 서버가 한다. 화면은 받은 값을 그대로 표시한다.
 */
export type OrderDetailView = OrderListItem & {
  orderNumber: string;
  message: string | null;
  /** 가장 최근 결제 시도(재조회용, DQ-6). 내부 상태 코드는 화면에 표시하지 않는다. */
  latestPayment: { paymentId: string; status: PaymentStatus } | null;
  customer: { nameMasked: string; phoneLast4: string; name?: string; phone?: string } | null;
  payment: { methodLabel: string; paidAt: string } | null;
  serverNow: string;
  viewer: { purpose: "BOOKING" | "LOOKUP" | "ORDER_ACCESS"; displayName: string | null };
  /**
   * 확인서(GET /orders/{id}/confirmation, PAID만). items는 ISSUED/USED 티켓 좌석만, validTicketAmount는 유효 티켓 가격 합
   * (원래 주문 금액 totalAmount와 다르며 환불 장부가 아니다). undefined = [DEV] 샘플(구분 없음).
   */
  confirmation?: { items: OrderListItem["items"]; validTicketAmount: number } | null;
};

export type OrderDetailResult =
  | { kind: "not-ready" }
  | { kind: "not-found" }
  /** 이 브라우저에 이 주문을 볼 권한(예매·조회 인증 또는 주문 접근 세션)이 없다. */
  | { kind: "identity-required" }
  | ({ kind: "dev-sample" } & OrderDetailView)
  | ({ kind: "live" } & OrderDetailView);
