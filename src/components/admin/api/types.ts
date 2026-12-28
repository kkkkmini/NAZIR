/**
 * 관리자 API 응답 타입 — 실제 서버 투영(src/server/admin/queries.ts 등)에서 옮겨 적은 것이다.
 * 문서가 아니라 구현을 기준으로 하며, 서버가 주지 않는 필드는 추가하지 않는다.
 * 금액은 정확한 정수 문자열(BigInt 직렬화), 시각은 ISO 문자열이다.
 */

export type AdminRole = "STAFF" | "SUPER_ADMIN";

export interface Page<T> {
  items: T[];
  limit: number;
  offset: number;
  hasMore: boolean;
}

export const ORDER_STATUSES = ["PENDING", "PAYMENT_CONFIRMING", "PAYMENT_UNKNOWN", "REVIEW_REQUIRED", "UNFULFILLED", "PAID", "CANCELED", "EXPIRED", "REFUNDED"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const PAYMENT_STATUSES = ["READY", "CONFIRMING", "UNKNOWN", "SUCCEEDED", "FAILED", "CANCELED"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
export const REFUND_STATUSES = ["REQUESTED", "VERIFYING", "COMPLETED", "FAILED", "WITHDRAWN"] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];
export const CASE_STATUSES = ["OPEN", "IN_PROGRESS", "RESOLVED"] as const;
export type CaseStatus = (typeof CASE_STATUSES)[number];
export const CASE_SEVERITIES = ["INFO", "WARN", "CRITICAL"] as const;
export type CaseSeverity = (typeof CASE_SEVERITIES)[number];
export const PAYMENT_ROLES = ["PRIMARY", "EXCESS"] as const;
export type PaymentRole = (typeof PAYMENT_ROLES)[number];

export interface OrderRow {
  id: string;
  orderNumber: string;
  sessionId: string;
  status: OrderStatus;
  totalAmount: string;
  currency: string;
  createdAt: string;
  holdExpiresAt: string | null;
  serverNow?: string;
  paidAt: string | null;
  paymentMode?: "PG"|"MANUAL_TRANSFER";
  discountKind?: import("@/shared/launch-discounts").DiscountKind | null;
  depositDueAt?: string|null;
  depositReportedAt?: string|null;
  activeSeatRefundStatus?: "REQUESTED"|"VERIFYING"|null;
  seatLabels?: string[];
  /** 서버 마스킹 값(첫 글자 + *). 복호화 실패·삭제 시 null. */
  customerName: string | null;
  /** Explicit server authorization for synthetic rehearsal contact display only. */
  contactUnmasked?: boolean;
  /** 서버 마스킹 값(끝 4자리만), 허용된 테스트 주문은 원문. */
  customerPhone: string | null;
}

export interface OrderItem {
  id: string;
  sessionSeatId: string;
  price: string;
  seatLabel: string | null;
  svgSeatId: string;
  holdStatus: string | null;
  holdEndedAt: string | null;
  ticketId: string | null;
  ticketNumber: string | null;
  ticketStatus: string | null;
}

export interface PaymentRow {
  id: string;
  orderId: string;
  provider: string;
  status: PaymentStatus;
  role: PaymentRole | null;
  methodType: string | null;
  requestedAmount: string;
  approvedAmount: string | null;
  refundedAmount: string;
  currency: string;
  cardCompany: string | null;
  easyPayProvider: string | null;
  approvedAt: string | null;
  createdAt: string;
  lastVerifiedAt: string | null;
}

export interface RefundRow {
  orderItemIds?: string[];
  id: string;
  orderId: string;
  paymentId: string;
  refundType: "SEAT" | "PAYMENT_EXCESS";
  totalAmount: string;
  status: RefundStatus;
  provider: string;
  verifiedAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

export interface StatusLog {
  id: string;
  fromStatus: string | null;
  toStatus: string;
  source: string;
  adminId?: string | null;
  createdAt: string;
}

export interface OrderDetail extends OrderRow {
  discountFamilyMemberName?: string | null;
  seatMoves?: {id:string;createdAt:string;adminName:string|null;from:string;to:string;reason:string}[];
  items: OrderItem[];
  payments: PaymentRow[];
  refunds: RefundRow[];
  logs: StatusLog[];
}

export interface PaymentDetail extends PaymentRow {
  logs: StatusLog[];
}

export interface ReviewCaseRow {
  id: string;
  caseType: string;
  severity: CaseSeverity;
  status: CaseStatus;
  orderId: string | null;
  paymentId: string | null;
  refundId: string | null;
  assignedAdminId: string | null;
  resolutionAction: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface AdminSessionInfo {
  id: string;
  showId: string;
  startsAt: string;
  endsAt: string | null;
  /** 운영 판매 상태(show_sessions.sales_status): ON_SALE | PAUSED | CLOSED | CANCELED */
  salesStatus: string;
}

export type SeatDisplayStatus = "AVAILABLE" | "HELD" | "SOLD" | "BLOCKED";

export interface AdminSeat {
  /** session_seats.id */
  id: string;
  /** 물리 상태: AVAILABLE | SOLD | BLOCKED */
  status: "AVAILABLE" | "SOLD" | "BLOCKED";
  price: string;
  svgSeatId: string;
  sectionName: string | null;
  rowLabel: string | null;
  seatNumber: string;
  seatLabel: string | null;
  holdStatus: string | null;
  holdExpiresAt: string | null;
  displayStatus: SeatDisplayStatus;
  orderId?:string|null;
  paymentMode?:string|null;
  depositReportedAt?:string|null;
  /** ACTIVE/CONFIRMING hold 행이 있음(만료됐지만 아직 정리되지 않은 hold 포함). */
  hasLiveHold: boolean;
  reserveReleaseEligible?: boolean;
  blockKind?: 'APPROVED_RESERVE'|'OPERATOR'|'RESTRICTED'|null;
  blockReason?: string | null;
  blockedAt?: string | null;
  blockedBy?: string | null;
  /**
   * 데모 어댑터 전용 표시 필드(실서버 응답에는 없다 → undefined).
   * 서버는 예비 사석과 기타 차단을 구분하지 않으므로 실서버 화면에서는 모두 '판매 차단'으로 표시한다.
   */
  reserve?: boolean;
}

export interface AdminSessionSeats {
  session: AdminSessionInfo;
  seats: AdminSeat[];
  serverNow?: string;
}

export interface SeatChangeResult {
  id: string;
  status: "AVAILABLE" | "BLOCKED";
  changed: boolean;
}

export interface AuditRow {
  id: string;
  adminId: string | null;
  adminName?: string | null;
  orderId?:string|null;
  orderNumber?:string|null;
  seatLabel?:string|null;
  reason?: string | null;
  beforeStatus?: string | null;
  afterStatus?: string | null;
  action: string;
  targetType: string;
  targetId: string | null;
  createdAt: string;
}

export interface DeadOutboxRow {
  id: string;
  orderId: string;
  eventType: string;
  version: string;
  attemptCount: number;
  failureCode: string | null;
  updatedAt: string;
}

export interface MonitoringData {
  alerts: { id: string; code: string; severity: string; createdAt: string; deliveryState: string }[];
  jobs: { job: string; startedAt: string; finishedAt: string | null; outcome: string | null }[];
  reports: { id: string; from: string; to: string; reportEntries: number; matchedLedgerRows: number; createdAt: string }[];
  deliveryStatus: "NOT_CONNECTED";
}

export interface RefundCreated {
  id: string;
  orderId: string;
  paymentId: string;
  refundType: "SEAT" | "PAYMENT_EXCESS";
  totalAmount: string;
  status: "REQUESTED";
}

export type RefundVerifyResult =
  | { kind: "PENDING"; reason: string; evidenceMatched?: boolean }
  | { kind: "SELECT_CANDIDATE"; ids: string[] }
  | { kind: "EVIDENCE_MATCHED"; id: string; selectionRecorded: boolean }
  | { kind: "ALREADY_COMPLETED"; id: string }
  | { kind: "SETTLED"; [k: string]: unknown };

export interface MfaBegin {
  challenge: string;
  secret: string;
  expiresAt: string;
  requiresCurrentCode: boolean;
}

/* 공개 카탈로그(공연·회차 탐색용, src/server/catalog/public-catalog.ts) */
export interface CatalogSessionCounts {
  available: number;
  held: number;
  sold: number;
  blocked: number;
  total: number;
}
export interface CatalogSession {
  id: string;
  startsAt: string;
  endsAt: string | null;
  status: string;
  sellable: boolean;
  maxSeatsPerOrder: number;
  seats: CatalogSessionCounts;
}
export interface CatalogShow {
  id: string;
  slug: string;
  title: string;
  status: "PUBLISHED" | "CLOSED";
  venue: { name: string; address: string | null; timezone: string };
  salesOpensAt: string | null;
  salesClosesAt: string | null;
}
