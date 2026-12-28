/**
 * 관리자 API 엔드포인트 — 실제 라우트(src/app/api/v1/admin/**)와 1:1. 서버에 없는 엔드포인트는 만들지 않는다.
 * 조회 파라미터는 서버 parseList 허용 목록만 보낸다(알 수 없는/중복 파라미터는 서버가 400으로 거부).
 */
import { adminClient, newIdempotencyKey, type AdminClient } from "./client";
import type { OpsSummary } from "./ops";
import type {
  AdminSessionSeats,
  AuditRow,
  CatalogSession,
  CatalogShow,
  DeadOutboxRow,
  MfaBegin,
  MonitoringData,
  OrderDetail,
  OrderRow,
  Page,
  PaymentDetail,
  PaymentRow,
  RefundCreated,
  RefundRow,
  RefundVerifyResult,
  ReviewCaseRow,
  SeatChangeResult,
} from "./types";

export const PAGE_SIZE_DEFAULT = 50;
export const PAGE_SIZE_MAX = 100;
export const OFFSET_MAX = 10000;

/** 빈 값은 보내지 않고, 값이 있는 키만 순서대로 직렬화한다. */
export function buildQuery(params: Record<string, string | number | null | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === null || v === undefined || v === "") continue;
    q.set(k, String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}

export interface ListQuery {
  limit?: number;
  offset?: number;
  status?: string | null;
}
export interface OrderListQuery extends ListQuery {
  q?: string | null;
  orderNumber?: string | null;
  sessionId?: string | null;
}
export interface ByOrderQuery extends ListQuery {
  orderId?: string | null;
}
export interface PaymentListQuery extends ByOrderQuery {
  role?: string | null;
}
export interface CaseListQuery extends ByOrderQuery {
  severity?: string | null;
}
export interface AuditQuery {
  actionGroup?: string | null;
  days?: number | null;
  q?: string | null;
  limit?: number;
  offset?: number;
  adminId?: string | null;
  targetId?: string | null;
  action?: string | null;
}

const enc = encodeURIComponent;

export function adminApi(c: AdminClient = adminClient()) {
  return {
    me: () => c.me(),
    login: (input: { email: string; password: string; mfaCode?: string } | { email: string; emailCode: string; remember?: boolean }) =>
      c.request<{ id: string; name: string; role: string }>("/admin/auth/login", { method: "POST", body: input, skipSessionCheck: true }),
    sendEmailCode: (input: { email: string }) => c.request<{sent:true}>("/admin/auth/email-code", { method: "POST", body: input, skipSessionCheck: true }),
    logout: () => c.request<null>("/admin/auth/logout", { method: "POST", body: {}, skipSessionCheck: true }),
    mfaBegin: (password: string) => c.request<MfaBegin>("/admin/auth/mfa/begin", { method: "POST", body: { password } }),
    mfaFinish: (input: { password: string; challenge: string; newCode: string; currentCode?: string }) =>
      c.request<{ enrolled: true; reauthenticationRequired: true }>("/admin/auth/mfa/finish", { method: "POST", body: input }),

    orders: ({q,...filters}: OrderListQuery) => q ? c.request<Page<OrderRow>>("/admin/orders",{method:"POST",body:{q,status:filters.status,sessionId:filters.sessionId,limit:filters.limit,offset:filters.offset}}) : c.request<Page<OrderRow>>(`/admin/orders${buildQuery({...filters})}`),
    ticketSales: () => c.request<Pick<OpsSummary, "trend" | "todaySales" | "ticketSales">>("/admin/stats/ticket-sales"),
    movePaidSeat: (orderId:string, body:{orderItemId:string;fromSeatId:string;toSeatId:string;reason:string}) => c.request<{from:string;to:string;ticketNumber:string}>(`/admin/orders/${enc(orderId)}/seat-move`,{method:"POST",body}),
    order: (id: string) => c.request<OrderDetail>(`/admin/orders/${enc(id)}`),
    revealPii: (orderId: string, field: "customerName" | "customerPhone", reason: PiiReason) =>
      c.request<{ field: string; value: string }>(`/admin/orders/${enc(orderId)}/pii-reveal`, { method: "POST", body: { field, reason } }),
    /** idempotencyKey: 같은 폼 제출의 재시도에는 같은 키를 넘긴다(서버 24시간 재생 보호). */
    createRefund: (orderId: string, body: RefundRequestBody, idempotencyKey: string = newIdempotencyKey()) =>
      c.request<RefundCreated>(`/admin/orders/${enc(orderId)}/refunds`, { method: "POST", body, idempotencyKey }),

    payments: (q: PaymentListQuery) => c.request<Page<PaymentRow>>(`/admin/payments${buildQuery({ ...q })}`),
    payment: (id: string) => c.request<PaymentDetail>(`/admin/payments/${enc(id)}`),

    refunds: (q: ByOrderQuery) => c.request<Page<RefundRow>>(`/admin/refunds${buildQuery({ ...q })}`),
    refundIntake: (id: string, body: RefundIntakeBody) =>
      c.request<{ id: string; recorded: true; changed: boolean }>(`/admin/refunds/${enc(id)}/intake`, { method: "POST", body }),
    refundApprove: (id: string) =>
      c.request<{ id: string; status: string; approved: true; changed: boolean }>(`/admin/refunds/${enc(id)}/approve`, { method: "POST", body: {} }),
    refundPgExecuted: (id: string, providerRefundId?: string) =>
      c.request<{ id: string; status: "VERIFYING"; changed: boolean; verification: "PENDING" }>(`/admin/refunds/${enc(id)}/pg-executed`, {
        method: "POST",
        body: providerRefundId ? { providerRefundId } : {},
      }),
    refundVerify: (id: string, providerRefundId?: string) =>
      c.request<RefundVerifyResult>(`/admin/refunds/${enc(id)}/verify`, { method: "POST", body: providerRefundId ? { providerRefundId } : {} }),
    refundWithdraw: (id: string, reason: string) =>
      c.request<{ id: string; status: "WITHDRAWN"; changed: boolean }>(`/admin/refunds/${enc(id)}/withdraw`, { method: "POST", body: { reason } }),

    reviewCases: (q: CaseListQuery) => c.request<Page<ReviewCaseRow>>(`/admin/review-cases${buildQuery({ ...q })}`),
    reviewCase: (id: string) => c.request<ReviewCaseRow>(`/admin/review-cases/${enc(id)}`),
    reviewAction: (id: string, action: "ACKNOWLEDGE" | "REQUERY", note: string) =>
      c.request<Record<string, unknown>>(`/admin/review-cases/${enc(id)}/actions`, { method: "POST", body: { action, note } }),

    sessionSeats: (sessionId: string) => c.request<AdminSessionSeats>(`/admin/sessions/${enc(sessionId)}/seats`),
    blockSeat: (seatId: string, reason?: string) => c.request<SeatChangeResult>(`/admin/session-seats/${enc(seatId)}/block`, { method: "POST", body: reason===undefined?{}:{reason} }),
    unblockSeat: (seatId: string, reason?: string) => c.request<SeatChangeResult>(`/admin/session-seats/${enc(seatId)}/unblock`, { method: "POST", body: reason===undefined?{}:{reason} }),
    /**
     * 좌석 배치 버전(venues.seat_map_version). 관리자 좌석 API가 버전을 주지 않아 공개 좌석 조회의 seatMap.version을 읽는다
     * (PUBLISHED 공연만). 실패하면 화면은 배치도 대신 열·번호 목록으로 표시한다(실패 시 닫힘).
     */
    seatMapVersion: (sessionId: string) =>
      c.request<{ seatMap?: { version?: unknown } }>(`/sessions/${enc(sessionId)}/seats`, { skipSessionCheck: true }).then((r) => (typeof r?.seatMap?.version === "string" ? r.seatMap.version : null)),

    deadOutbox: (limit = PAGE_SIZE_DEFAULT) => c.request<{ items: DeadOutboxRow[] }>(`/admin/outbox${buildQuery({ status: "DEAD", limit })}`),
    retryOutbox: (id: string, reason: string) =>
      c.request<{ id: string; status: "PENDING" }>(`/admin/outbox/${enc(id)}/retry`, { method: "POST", body: { reason } }),

    auditLogs: (q: AuditQuery) => c.request<Page<AuditRow>>(`/admin/audit-logs${buildQuery({ ...q })}`),
    monitoring: (limit = PAGE_SIZE_DEFAULT) => c.request<MonitoringData>(`/admin/monitoring${buildQuery({ limit })}`),
    accountControl: (adminId: string, action: "DEACTIVATE" | "REVOKE_SESSIONS", reason: AccountControlReason) =>
      c.request<{ id: string; active: boolean; revokedSessions: number; changed: boolean }>(`/admin/accounts/${enc(adminId)}/control`, {
        method: "POST",
        body: { action, reason },
      }),

    /* 공개 카탈로그 — 관리자 전용 공연·회차 목록 API가 없어 공개 API로 탐색한다(PUBLISHED·CLOSED 공연만 보임). */
    shows: () => c.request<{ items: CatalogShow[] }>("/shows", { skipSessionCheck: true }),
    showSessions: (showId: string) => c.request<{ items: CatalogSession[] }>(`/shows/${enc(showId)}/sessions`, { skipSessionCheck: true }),
  };
}

export type AdminApi = ReturnType<typeof adminApi>;

export const PII_REASONS = ["CUSTOMER_CONTACT", "BOOKING_VERIFICATION", "REFUND_SUPPORT"] as const;
export type PiiReason = (typeof PII_REASONS)[number];
export const ACCOUNT_CONTROL_REASONS = ["STAFF_DEPARTURE", "SECURITY_INCIDENT", "ACCESS_REVIEW"] as const;
export type AccountControlReason = (typeof ACCOUNT_CONTROL_REASONS)[number];
export const INTAKE_CHANNELS = ["KAKAO_CHANNEL", "EMAIL"] as const;
export const INTAKE_PHYSICAL = ["NOT_COLLECTED_CONFIRMED", "RECOVERED_AND_INVALIDATED"] as const;

export type RefundRequestBody =
  | { paymentId: string; refundType: "SEAT"; items: { orderItemId: string; amount: number }[]; reason: string }
  | { paymentId: string; refundType: "PAYMENT_EXCESS"; amount: number; reason: string };

export interface RefundIntakeBody {
  receivedAt: string;
  channel: (typeof INTAKE_CHANNELS)[number];
  physicalStatus: (typeof INTAKE_PHYSICAL)[number];
  customerVerified: true;
}
