/**
 * 운영 목표 경험(OpsApi) — 1차 검수 피드백으로 합의했지만 실서버 관리자 API가 아직 없는 기능의 계약.
 *
 * - 데모(/admin/demo)에서만 합성 데이터로 구현된다(demo/ops.ts). 실서버 콘솔에서는 AdminEnv.ops === null이며,
 *   화면은 이 기능을 숨기거나 "서버 미지원"으로 안내한다. 실서버 API를 이 형태로 흉내 내거나 가짜 성공을 만들지 않는다.
 * - 실제 연결 시 필요한 서버 계약은 A2_TO_F_BACKEND_REQUESTS.md에 적었다. 필드 이름은 그 요청(BE-08·16·19, BE-20~33)과 맞춘다.
 */
import type { AdminSeat, OrderDetail, OrderRow, RefundRow } from "./types";

/* ───────── 예매 검색(BE-20) ───────── */
export type BookingStateKey =
  | "CONFIRMED"
  | "PAYMENT_PENDING"
  | "PAYMENT_FAILED"
  | "PAYMENT_CONFIRMING"
  | "PAYMENT_UNKNOWN"
  | "NEEDS_REVIEW"
  | "APPROVED_NOT_ISSUED"
  | "UNFULFILLED"
  | "EXPIRED"
  | "ORDER_CANCELED"
  | "REFUND_REQUESTED"
  | "REFUND_PROCESSING"
  | "REFUND_FAILED"
  | "PARTIAL_CANCELED"
  | "CANCELED"
  | "UNKNOWN";
export type BookingFlag = "EXCESS_PAYMENT" | "REFUND_FAILED" | "SEAT_CHANGED" | "PAYMENT_UNKNOWN_PROLONGED";

export interface BookingQuery {
  /** 예매번호·이름·전화번호(하이픈 무시) 중 하나 */
  q?: string;
  sessionId?: string | null;
  state?: BookingStateKey | null;
  /** KST 날짜(YYYY-MM-DD) */
  from?: string | null;
  to?: string | null;
  flag?: BookingFlag | null;
  /** 빠른 탭(데모 전용 — 운영 서버 미지원, BE-34) */
  tab?: "confirmed" | "action" | "canceled" | null;
  offset?: number;
  limit?: number;
}

export interface BookingRow extends OrderRow {
  /** 전체 이름·연락처(목표 정책 — 인증된 관리자 전체 열람, BE-21) */
  fullName: string;
  fullPhone: string;
  seatCount: number;
  activeSeatCount: number;
  seatLabels: string[];
  state: BookingStateKey;
  flags: BookingFlag[];
}

export interface SeatMove {
  id: string;
  orderItemId: string;
  fromLabel: string;
  toLabel: string;
  reason: string;
  adminName: string;
  at: string;
}

export interface BookingDetail extends OrderDetail {
  fullName: string;
  fullPhone: string;
  state: BookingStateKey;
  flags: BookingFlag[];
  moves: SeatMove[];
  /** 환불 건별 대상 좌석(order item id) */
  refundItems: Record<string, string[]>;
  /** 환불 실패 사유(데모) */
  refundFailures: Record<string, string>;
  /** 이 예매에 연결된 미해결 검토 사안 종류(예외 안내의 원인 설명용) */
  openCases: string[];
}

/* ───────── 환불(BE-23·24) ───────── */
export interface RefundQuote {
  items: { orderItemId: string; seatLabel: string; price: string }[];
  /** 취소 대상 금액(좌석 가격 합) */
  gross: string;
  fee: string;
  net: string;
  /** 수수료 근거(데모: 가상 정책 문구) */
  feeNote: string;
  /** 공연까지 남은 날짜 */
  daysBefore: number;
  refundable: boolean;
  blockedReason: string | null;
}

export interface RefundOutcome {
  refundId: string;
  status: RefundRow["status"];
  amount: string;
  message: string;
}

/* ───────── 좌석(BE-25·26·27) ───────── */
export type SeatOp = "BLOCK" | "UNBLOCK";

export interface SeatMoveResult {
  orderId: string;
  orderNumber: string;
  from: string;
  to: string;
  ticketNumber: string;
}

/* ───────── 운영 현황(BE-08·28) ───────── */
export interface SessionSummary {
  sessionId: string;
  startsAt: string;
  salesStatus: string;
  total: number;
  sold: number;
  held: number;
  available: number;
  /** 아직 개방하지 않은 예비 사석 */
  reserveClosed: number;
  /** 개방한 예비 사석 */
  reserveOpened: number;
  /** 운영 차단(예비 사석 제외) */
  blocked: number;
  /** 판매 개방 좌석 = 판매 + 점유 + 판매 가능 */
  openSeats: number;
}

export interface TaskItem {
  key: "REFUND_REQUESTED" | "REFUND_FAILED" | "APPROVED_NOT_ISSUED" | "NEEDS_REVIEW" | "PAYMENT_UNKNOWN_PROLONGED" | "EXCESS_PAYMENT" | "OTHER_CASES" | "SHEETS_FAILED";
  label: string;
  hint: string;
  count: number;
  tone: "red" | "amber" | "blue" | "gray";
  href: string;
}

export type HealthState = "OK" | "WARN" | "DOWN" | "UNKNOWN";
export interface ServiceItem {
  key: "BOOKING" | "PAYMENT" | "DATA" | "SHEETS";
  label: string;
  state: HealthState;
  detail: string;
}

export interface OpsSummary {
  asOf: string;
  show: { title: string; venue: string; firstStartsAt: string; lastStartsAt: string; salesStatus: string };
  soldTickets: number;
  openSeats: number;
  /** 유효 티켓 금액(판매 완료 좌석 가격 합) */
  ticketSales: string;
  /** 결제 승인 합계(중복·초과 결제 포함) */
  approvedTotal: string;
  refundedTotal: string;
  /** 승인 합계 − 환불 완료 */
  netPaid: string;
  /** 아직 반환하지 않은 중복·초과 결제 */
  excessOutstanding: string;
  sessions: SessionSummary[];
  tasks: TaskItem[];
  urgent: { title: string; detail: string; href: string }[];
  /**
   * 최근 14일(KST, 오늘 포함). tickets = 그날 결제 완료된 티켓 수(이후 환불돼도 그날 판매로 셈).
   * salesDelta = 그날 판매 티켓 금액 − 그날 완료된 좌석 환불 금액. cumulative = 그날 끝의 티켓 판매액(오늘 값 = ticketSales).
   */
  trend: { date: string; tickets: number; salesDelta: string; cumulative: string }[];
  /** 오늘(KST) 판매액 변화 = trend 마지막 날 salesDelta */
  todaySales: string;
  recent: { id: string; orderNumber: string; name: string; seats: number; amount: string; at: string; sessionId: string }[];
  services: ServiceItem[];
}

/* ───────── 작업 기록(BE-16·29) ───────── */
export interface ActivityRow {
  id: string;
  at: string;
  adminId: string;
  adminName: string;
  action: string;
  /** 사람이 읽는 대상(예: 3회 · C열 5번, DEMO-000123) */
  target: string;
  sessionId: string | null;
  orderId: string | null;
  orderNumber: string | null;
  seatLabels: string[];
  before: string | null;
  after: string | null;
  reason: string | null;
  result: "SUCCESS" | "FAILED";
}
export interface ActivityQuery {
  q?: string;
  adminId?: string | null;
  action?: string | null;
  from?: string | null;
  to?: string | null;
  offset?: number;
  limit?: number;
}

/* ───────── 설정(BE-06·30) ───────── */
export interface AdminAccount {
  id: string;
  name: string;
  email: string;
  role: "STAFF" | "SUPER_ADMIN";
  active: boolean;
  mfaEnrolled: boolean;
  lastLoginAt: string | null;
}

export interface SheetsStatus {
  state: HealthState;
  lastSyncedAt: string | null;
  synced: number;
  pending: number;
  failed: number;
  sheetLabel: string;
  failures: { id: string; orderNumber: string | null; event: string; failureCode: string | null; at: string; retryable: boolean }[];
}

export interface OpsApi {
  summary(): Promise<OpsSummary>;
  searchBookings(q: BookingQuery): Promise<{ items: BookingRow[]; total: number }>;
  booking(id: string): Promise<BookingDetail>;
  refundQuote(orderId: string, itemIds: string[]): Promise<RefundQuote>;
  refundSeats(orderId: string, body: { itemIds: string[]; reason: string }, idempotencyKey: string): Promise<RefundOutcome>;
  refundExcess(paymentId: string, reason: string, idempotencyKey: string): Promise<RefundOutcome>;
  /** 요청된 환불 실행·실패가 확정된 같은 환불 재실행(결제 취소를 실행한다). 상태 확인 중(VERIFYING)은 거부. */
  processRefund(refundId: string, reason: string): Promise<RefundOutcome>;
  /** 환불 상태 확인 — 이미 요청한 결제 취소의 결과만 조회한다. 결제 취소를 다시 실행하지 않는다. */
  verifyRefund(refundId: string): Promise<RefundOutcome>;
  changeSeat(seatId: string, op: SeatOp, reason: string): Promise<{ changed: boolean }>;
  moveSeat(body: { orderItemId: string; toSeatId: string; reason: string }, idempotencyKey: string): Promise<SeatMoveResult>;
  seatOwner(seatId: string): Promise<{ orderId: string; orderNumber: string; orderItemId: string; name: string; seatLabel: string; ticketStatus: string | null; movable: boolean; reason: string | null } | null>;
  activity(q: ActivityQuery): Promise<{ items: ActivityRow[]; total: number }>;
  admins(): Promise<AdminAccount[]>;
  sheets(): Promise<SheetsStatus>;
}

export type { AdminSeat };
