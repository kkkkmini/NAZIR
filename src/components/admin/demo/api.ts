/**
 * /admin/demo 전용 데이터 어댑터 — 실제 관리자 API(AdminApi)와 같은 모양이지만, 브라우저 메모리의 합성 데이터(DemoStore)만
 * 읽고 바꾼다. fetch를 호출하지 않으므로 실제 서버·DB·PG·이메일·Sheets에 아무 요청도 가지 않는다(단위 테스트로 확인).
 *
 * 변경 규칙은 실서버의 판단 조건(좌석 차단/해제, 환불 상태 전이, 권한)을 따라 흉내 낸다 — 화면이 거부 안내까지 검수되도록.
 * 실서버와 다른 점(데모 전용): 좌석 응답의 reserve 표시 필드, 판매·매출 집계(insights), MFA 등록·로그인 미지원.
 */
import { AdminApiError, type AdminMe } from "../api/client";
import type { AccountControlReason, AdminApi, AuditQuery, ByOrderQuery, CaseListQuery, OrderListQuery, PaymentListQuery, PiiReason, RefundIntakeBody, RefundRequestBody } from "../api/endpoints";
import type { SalesInsights } from "../api/insights";
import type { AdminSeat, CatalogSession, OrderDetail, OrderRow, Page, PaymentRow, RefundRow, RefundVerifyResult, ReviewCaseRow } from "../api/types";
import { can, type Capability } from "../model/permissions";
import { DEMO_LAYOUT_VERSION, DEMO_PRICE, DEMO_SHOW, type DemoOrder, type DemoPayment, type DemoRefund, type DemoSeat, type DemoSession, type DemoStore } from "./data";

export interface DemoOptions {
  store: DemoStore;
  me: () => AdminMe;
  /** 응답 지연(ms) — 로딩 상태 검수용. 테스트에서는 0. */
  latency?: number;
  now?: () => number;
}

const err = (status: number, code: string, message: string, reason?: string) => new AdminApiError(status, code, message, reason ? { reason } : {});
const notFound = () => err(404, "NOT_FOUND", "대상을 찾을 수 없습니다.");
const conflict = (reason: string) => err(409, "INVALID_STATE_TRANSITION", "현재 상태에서는 처리할 수 없습니다.", reason);
const notEligible = (reason: string) => err(422, "REFUND_NOT_ELIGIBLE", "환불 가능 조건을 충족하지 않습니다.", reason);
const unsupported = () => err(400, "DEMO_UNSUPPORTED", "데모 환경에서는 체험할 수 없는 기능입니다.");

function page<T>(rows: T[], limit = 50, offset = 0): Page<T> {
  return { items: rows.slice(offset, offset + limit), limit, offset, hasMore: rows.length > offset + limit };
}

function stripOrder(o: DemoOrder): OrderRow {
  return { id: o.id, orderNumber: o.orderNumber, sessionId: o.sessionId, status: o.status, totalAmount: o.totalAmount, currency: o.currency, createdAt: o.createdAt, holdExpiresAt: o.holdExpiresAt, paidAt: o.paidAt, customerName: o.customerName, customerPhone: o.customerPhone };
}
function stripPayment(p: DemoPayment): PaymentRow {
  return { id: p.id, orderId: p.orderId, provider: p.provider, status: p.status, role: p.role, methodType: p.methodType, requestedAmount: p.requestedAmount, approvedAmount: p.approvedAmount, refundedAmount: p.refundedAmount, currency: p.currency, cardCompany: p.cardCompany, easyPayProvider: p.easyPayProvider, approvedAt: p.approvedAt, createdAt: p.createdAt, lastVerifiedAt: p.lastVerifiedAt };
}
function stripRefund(r: DemoRefund): RefundRow {
  return { id: r.id, orderId: r.orderId, paymentId: r.paymentId, refundType: r.refundType, totalAmount: r.totalAmount, status: r.status, provider: r.provider, verifiedAt: r.verifiedAt, completedAt: r.completedAt, createdAt: r.createdAt };
}

export function createDemoApi(opts: DemoOptions): AdminApi & { insights: () => Promise<SalesInsights> } {
  const s = opts.store;
  const now = opts.now ?? (() => Date.now());
  const latency = opts.latency ?? 220;
  const iso = () => new Date(now()).toISOString();
  let seq = s.seq.id + 10_000;
  const newId = () => {
    seq += 1;
    const h = seq.toString(16).padStart(8, "0");
    return `d${h.slice(1)}-0e00-4000-8000-${h}0e00`;
  };
  const idem = new Map<string, unknown>();

  async function wait<T>(fn: () => T): Promise<T> {
    if (latency > 0) await new Promise((r) => setTimeout(r, latency * (0.6 + Math.random() * 0.8)));
    sweep();
    return structuredClone(fn());
  }

  function need(cap: Capability): AdminMe {
    const me = opts.me();
    if (!can(me.role, cap)) throw err(403, "ADMIN_PERMISSION_DENIED", "권한이 없습니다.");
    return me;
  }
  function audit(action: string, targetType: string, targetId: string) {
    s.audit.unshift({ id: newId(), adminId: opts.me().id, action, targetType, targetId, createdAt: iso() });
  }

  /** 예약 작업 흉내: 만료된 점유를 정리하고 주문을 만료 처리한다(실서버 expire-orders). */
  function sweep() {
    const t = now();
    for (const sess of s.sessions)
      for (const seat of sess.seats) {
        if (seat.hold?.status === "ACTIVE" && seat.hold.expiresAt <= t) {
          const o = s.orders.find((x) => x.id === seat.hold!.orderId);
          seat.hold = null;
          if (o && o.status === "PENDING") {
            o.status = "EXPIRED";
            o.logs.push({ id: newId(), fromStatus: "PENDING", toStatus: "EXPIRED", source: "EXPIRY_JOB", createdAt: iso() });
            for (const it of o.items) {
              it.holdStatus = "EXPIRED";
              it.holdEndedAt = iso();
            }
          }
        }
      }
  }

  const findSession = (id: string) => s.sessions.find((x) => x.id === id);
  const findSeat = (id: string): { sess: DemoSession; seat: DemoSeat } | null => {
    for (const sess of s.sessions) {
      const seat = sess.seats.find((x) => x.id === id);
      if (seat) return { sess, seat };
    }
    return null;
  };
  const findOrder = (id: string) => s.orders.find((o) => o.id === id);
  const findRefund = (id: string) => s.refunds.find((r) => r.id === id);

  function adminSeat(seat: DemoSeat): AdminSeat {
    const t = now();
    const liveHold = seat.hold !== null;
    const holdValid = seat.hold !== null && (seat.hold.status === "CONFIRMING" || seat.hold.expiresAt > t);
    const display = seat.status === "SOLD" ? "SOLD" : seat.status === "BLOCKED" ? "BLOCKED" : holdValid ? "HELD" : "AVAILABLE";
    return {
      id: seat.id,
      status: seat.status,
      price: String(DEMO_PRICE),
      svgSeatId: seat.key,
      sectionName: null,
      rowLabel: seat.row,
      seatNumber: seat.number,
      seatLabel: `${seat.row}열 ${seat.number}번`,
      holdStatus: seat.hold?.status ?? null,
      holdExpiresAt: seat.hold ? new Date(seat.hold.expiresAt).toISOString() : null,
      displayStatus: display,
      hasLiveHold: liveHold,
      reserve: seat.status === "BLOCKED" ? seat.reserve : undefined,
    };
  }

  function counts(sess: DemoSession) {
    const c = { available: 0, held: 0, sold: 0, blocked: 0, total: 0 };
    for (const seat of sess.seats) {
      const d = adminSeat(seat).displayStatus;
      c.total++;
      if (d === "AVAILABLE") c.available++;
      else if (d === "HELD") c.held++;
      else if (d === "SOLD") c.sold++;
      else c.blocked++;
    }
    return c;
  }

  function catalogSession(sess: DemoSession): CatalogSession {
    const seats = counts(sess);
    const status = sess.salesStatus !== "ON_SALE" ? sess.salesStatus : seats.available === 0 ? (seats.held > 0 ? "TEMPORARILY_UNAVAILABLE" : "SOLD_OUT") : "ON_SALE";
    return { id: sess.id, startsAt: sess.startsAt, endsAt: sess.endsAt, status, sellable: status === "ON_SALE", maxSeatsPerOrder: 10, seats };
  }

  function orderDetail(o: DemoOrder): OrderDetail {
    return {
      ...stripOrder(o),
      items: o.items,
      payments: s.payments.filter((p) => p.orderId === o.id).map(stripPayment),
      refunds: s.refunds.filter((r) => r.orderId === o.id).map(stripRefund),
      logs: o.logs,
    };
  }

  function changeSeat(seatId: string, op: "BLOCK" | "UNBLOCK") {
    need(op === "BLOCK" ? "SEAT_BLOCK" : "SEAT_UNBLOCK");
    const f = findSeat(seatId);
    if (!f) throw notFound();
    const { seat } = f;
    const to = op === "BLOCK" ? "BLOCKED" : "AVAILABLE";
    const from = op === "BLOCK" ? "AVAILABLE" : "BLOCKED";
    if (seat.status === "SOLD") throw conflict("SOLD");
    if (seat.hold) throw conflict("LIVE_HOLD");
    if (seat.status === to) return { id: seat.id, status: to, changed: false } as const;
    if (seat.status !== from) throw conflict(seat.status);
    seat.status = to;
    if (op === "UNBLOCK") seat.reserve = false;
    audit(op === "BLOCK" ? "SEAT_BLOCK" : "SEAT_UNBLOCK", "SESSION_SEAT", seat.id);
    return { id: seat.id, status: to, changed: true } as const;
  }

  function balance(p: DemoPayment): bigint {
    let used = BigInt(0);
    for (const r of s.refunds) if (r.paymentId === p.id && (r.status === "REQUESTED" || r.status === "VERIFYING" || r.status === "COMPLETED")) used += BigInt(r.totalAmount);
    return BigInt(p.approvedAmount ?? "0") - used;
  }

  function settle(r: DemoRefund) {
    r.status = "COMPLETED";
    r.verifiedAt = iso();
    r.completedAt = iso();
    const p = s.payments.find((x) => x.id === r.paymentId)!;
    p.refundedAmount = String(BigInt(p.refundedAmount) + BigInt(r.totalAmount));
  }

  const api: AdminApi & { insights: () => Promise<SalesInsights> } = {
    me: () => wait(() => opts.me()),
    login: () => Promise.reject(unsupported()),
    logout: () => wait(() => null),
    mfaBegin: () => Promise.reject(unsupported()),
    mfaFinish: () => Promise.reject(unsupported()),

    orders: (q: OrderListQuery) =>
      wait(() => {
        need("READ");
        const rows = s.orders.filter((o) => (!q.status || o.status === q.status) && (!q.orderNumber || o.orderNumber === q.orderNumber) && (!q.sessionId || o.sessionId === q.sessionId));
        return page(rows.map(stripOrder), q.limit, q.offset);
      }),
    order: (id: string) =>
      wait(() => {
        need("READ");
        const o = findOrder(id);
        if (!o) throw notFound();
        return orderDetail(o);
      }),
    revealPii: (orderId: string, field: "customerName" | "customerPhone", reason: PiiReason) =>
      wait(() => {
        need("PII_REVEAL");
        void reason;
        const o = findOrder(orderId);
        if (!o) throw notFound();
        audit("PII_REVEAL", "ORDER", o.id);
        return { field, value: field === "customerName" ? o.rawName : o.rawPhone };
      }),
    createRefund: (orderId: string, body: RefundRequestBody, key?: string) =>
      wait(() => {
        need("REFUND_REQUEST");
        if (key && idem.has(key)) return idem.get(key) as never;
        const o = findOrder(orderId);
        if (!o) throw notFound();
        const p = s.payments.find((x) => x.id === body.paymentId && x.orderId === o.id);
        if (!p || p.status !== "SUCCEEDED") throw notEligible("PAYMENT_NOT_ELIGIBLE");
        let total: bigint;
        let itemIds: string[] = [];
        if (body.refundType === "SEAT") {
          if (p.role !== "PRIMARY") throw notEligible("PAYMENT_NOT_ELIGIBLE");
          if (o.status !== "PAID") throw notEligible("ORDER_NOT_PAID");
          total = BigInt(0);
          for (const it of body.items) {
            const item = o.items.find((i) => i.id === it.orderItemId);
            if (!item) throw notEligible("ITEM_NOT_IN_ORDER");
            if (item.ticketStatus !== "ISSUED") throw notEligible("SEAT_NOT_ELIGIBLE");
            if (String(it.amount) !== item.price) throw notEligible("SEAT_AMOUNT_MUST_EQUAL_PRICE");
            if (s.refunds.some((r) => r.itemIds.includes(item.id) && r.status !== "WITHDRAWN" && r.status !== "FAILED")) throw notEligible("ITEM_ALREADY_REFUNDING");
            total += BigInt(it.amount);
          }
          itemIds = body.items.map((i) => i.orderItemId);
        } else {
          if (p.role !== "EXCESS") throw notEligible("PAYMENT_NOT_ELIGIBLE");
          total = BigInt(body.amount);
        }
        if (total > balance(p)) throw notEligible("AMOUNT_EXCEEDS_AVAILABLE");
        const r: DemoRefund = {
          id: newId(),
          orderId: o.id,
          paymentId: p.id,
          refundType: body.refundType,
          totalAmount: total.toString(),
          status: "REQUESTED",
          provider: p.provider,
          verifiedAt: null,
          completedAt: null,
          createdAt: iso(),
          itemIds,
          intake: false,
          approved: false,
          pgExecuted: false,
          providerRefundId: null,
          candidates: [`demo_cancel_${newId().slice(-6)}`],
          evidenceMatched: false,
        };
        s.refunds.unshift(r);
        audit("REFUND_REQUEST", "REFUND", r.id);
        const out = { id: r.id, orderId: r.orderId, paymentId: r.paymentId, refundType: r.refundType, totalAmount: r.totalAmount, status: "REQUESTED" as const };
        if (key) idem.set(key, out);
        return out;
      }),

    payments: (q: PaymentListQuery) =>
      wait(() => {
        need("READ");
        const rows = s.payments.filter((p) => (!q.status || p.status === q.status) && (!q.role || p.role === q.role) && (!q.orderId || p.orderId === q.orderId));
        return page(rows.map(stripPayment), q.limit, q.offset);
      }),
    payment: (id: string) =>
      wait(() => {
        need("READ");
        const p = s.payments.find((x) => x.id === id);
        if (!p) throw notFound();
        return { ...stripPayment(p), logs: p.logs };
      }),

    refunds: (q: ByOrderQuery) =>
      wait(() => {
        need("READ");
        const rows = s.refunds.filter((r) => (!q.status || r.status === q.status) && (!q.orderId || r.orderId === q.orderId));
        return page(rows.map(stripRefund), q.limit, q.offset);
      }),
    refundIntake: (id: string, body: RefundIntakeBody) =>
      wait(() => {
        need("REFUND_REQUEST");
        const r = findRefund(id);
        if (!r) throw notFound();
        if (r.refundType !== "SEAT" || r.status !== "REQUESTED") throw conflict("REFUND_NOT_REQUESTED");
        if (new Date(body.receivedAt).getTime() > now()) throw notEligible("RECEIPT_TIME_NOT_ELIGIBLE");
        if (r.intake) return { id, recorded: true as const, changed: false };
        r.intake = true;
        audit("SEAT_REFUND_INTAKE", "REFUND", r.id);
        return { id, recorded: true as const, changed: true };
      }),
    refundApprove: (id: string) =>
      wait(() => {
        need("REFUND_APPROVE");
        const r = findRefund(id);
        if (!r) throw notFound();
        if (r.status !== "REQUESTED") throw conflict(r.status);
        if (r.refundType === "SEAT" && !r.intake) throw conflict("INTAKE_REQUIRED");
        if (r.approved) return { id, status: r.status, approved: true as const, changed: false };
        r.approved = true;
        audit("REFUND_APPROVE", "REFUND", r.id);
        return { id, status: r.status, approved: true as const, changed: true };
      }),
    refundPgExecuted: (id: string, providerRefundId?: string) =>
      wait(() => {
        need("REFUND_RECORD");
        const r = findRefund(id);
        if (!r) throw notFound();
        if (r.status === "VERIFYING" && r.pgExecuted) return { id, status: "VERIFYING" as const, changed: false, verification: "PENDING" as const };
        if (r.status !== "REQUESTED") throw conflict(r.status);
        if (!r.approved) throw conflict("APPROVAL_REQUIRED");
        r.status = "VERIFYING";
        r.pgExecuted = true;
        if (providerRefundId) r.providerRefundId = providerRefundId;
        audit("REFUND_PG_EXECUTED", "REFUND", r.id);
        return { id, status: "VERIFYING" as const, changed: true, verification: "PENDING" as const };
      }),
    refundVerify: (id: string, providerRefundId?: string) =>
      wait((): RefundVerifyResult => {
        need("REFUND_VERIFY");
        const r = findRefund(id);
        if (!r) throw notFound();
        if (r.status === "COMPLETED") return { kind: "ALREADY_COMPLETED", id: r.providerRefundId ?? "" };
        if (r.status !== "VERIFYING") return { kind: "PENDING", reason: "REFUND_NOT_VERIFYING" };
        if (providerRefundId) {
          if (r.providerRefundId && r.providerRefundId !== providerRefundId) return { kind: "PENDING", reason: "SELECTION_ALREADY_RECORDED" };
          if (!r.providerRefundId && !r.candidates.includes(providerRefundId)) return { kind: "PENDING", reason: "SELECTED_CANCEL_NOT_VERIFIED" };
          const first = !r.providerRefundId;
          r.providerRefundId = providerRefundId;
          r.evidenceMatched = true;
          if (first) audit("REFUND_SELECT_CANCEL", "REFUND", r.id);
          return { kind: "EVIDENCE_MATCHED", id: providerRefundId, selectionRecorded: first };
        }
        if (!r.providerRefundId) return r.candidates.length ? { kind: "SELECT_CANDIDATE", ids: [...r.candidates] } : { kind: "PENDING", reason: "NO_VERIFIED_CANDIDATE" };
        r.evidenceMatched = true;
        if (r.refundType === "PAYMENT_EXCESS") {
          settle(r);
          return { kind: "SETTLED", id: r.providerRefundId };
        }
        // 실서버와 같게: 좌석 환불의 최종 정산은 아직 비활성 — 검증 중 유지.
        return { kind: "PENDING", reason: "SEAT_REFUND_NOT_READY", evidenceMatched: true };
      }),
    refundWithdraw: (id: string, reason: string) =>
      wait(() => {
        need("REFUND_WITHDRAW");
        void reason;
        const r = findRefund(id);
        if (!r) throw notFound();
        if (r.status === "WITHDRAWN") return { id, status: "WITHDRAWN" as const, changed: false };
        if (r.status !== "REQUESTED" || r.pgExecuted) throw conflict(r.status);
        r.status = "WITHDRAWN";
        audit("REFUND_WITHDRAW", "REFUND", r.id);
        return { id, status: "WITHDRAWN" as const, changed: true };
      }),

    reviewCases: (q: CaseListQuery) =>
      wait(() => {
        need("READ");
        const rows = s.cases.filter((c) => (!q.status || c.status === q.status) && (!q.severity || c.severity === q.severity) && (!q.orderId || c.orderId === q.orderId));
        return page(rows, q.limit, q.offset);
      }),
    reviewCase: (id: string) =>
      wait(() => {
        need("READ");
        const c = s.cases.find((x) => x.id === id);
        if (!c) throw notFound();
        return c;
      }),
    reviewAction: (id: string, action: "ACKNOWLEDGE" | "REQUERY", note: string) =>
      wait((): Record<string, unknown> => {
        void note;
        const c = s.cases.find((x) => x.id === id) as ReviewCaseRow | undefined;
        if (!c) throw notFound();
        if (c.status === "RESOLVED") throw conflict("RESOLVED");
        if (action === "ACKNOWLEDGE") {
          const me = need("REVIEW_GENERAL");
          if (c.severity !== "INFO") throw conflict("NOT_INFORMATIONAL");
          Object.assign(c, { status: "RESOLVED", resolutionAction: "ACKNOWLEDGE", resolvedAt: iso(), assignedAdminId: me.id });
          audit("ACKNOWLEDGE", "REVIEW_CASE", c.id);
          return { id: c.id, status: "RESOLVED", changed: true };
        }
        const me = need("PAYMENT_REQUERY");
        const p = s.payments.find((x) => x.id === c.paymentId);
        if (!p || p.status !== "UNKNOWN") throw conflict("PAYMENT_NOT_UNKNOWN");
        audit("PAYMENT_REQUERY", "REVIEW_CASE", c.id);
        // 데모 시나리오: PG 조회 결과 승인 확인 → 결제 성공·주문 결제 완료·좌석 판매·발권.
        const o = findOrder(p.orderId)!;
        p.status = "SUCCEEDED";
        p.role = "PRIMARY";
        p.approvedAmount = p.requestedAmount;
        p.approvedAt = iso();
        p.lastVerifiedAt = iso();
        p.logs.push({ id: newId(), fromStatus: "UNKNOWN", toStatus: "SUCCEEDED", source: "PG_REQUERY", createdAt: iso() });
        o.logs.push({ id: newId(), fromStatus: o.status, toStatus: "PAID", source: "PG_REQUERY", createdAt: iso() });
        o.status = "PAID";
        o.paidAt = iso();
        const sess = findSession(o.sessionId)!;
        o.items.forEach((it, k) => {
          const seat = sess.seats.find((x) => x.id === it.sessionSeatId)!;
          seat.status = "SOLD";
          seat.hold = null;
          Object.assign(it, { holdStatus: "CONVERTED", holdEndedAt: iso(), ticketId: newId(), ticketNumber: `T-DEMO-${o.orderNumber.slice(-4)}-${k + 1}`, ticketStatus: "ISSUED" });
        });
        Object.assign(c, { status: "RESOLVED", resolutionAction: "REQUERY", resolvedAt: iso(), assignedAdminId: me.id });
        // 실서버 runTargetedPaymentRecovery 응답 형태와 같게 돌려준다.
        return { kind: "CHECKED", results: { approved: 1, failed: 0, rescheduled: 0, lost_claim: 0, error: 0 }, reasons: {} };
      }),

    sessionSeats: (sessionId: string) =>
      wait(() => {
        need("READ");
        const sess = findSession(sessionId);
        if (!sess) throw notFound();
        return { session: { id: sess.id, showId: DEMO_SHOW.id, startsAt: sess.startsAt, endsAt: sess.endsAt, salesStatus: sess.salesStatus }, seats: sess.seats.map(adminSeat) };
      }),
    blockSeat: (seatId: string) => wait(() => changeSeat(seatId, "BLOCK")),
    unblockSeat: (seatId: string) => wait(() => changeSeat(seatId, "UNBLOCK")),
    seatMapVersion: (sessionId: string) =>
      wait(() => {
        if (!findSession(sessionId)) throw notFound();
        return DEMO_LAYOUT_VERSION as string | null;
      }),

    deadOutbox: (limit = 50) =>
      wait(() => {
        need("READ");
        return { items: s.outbox.filter((e) => e.status === "DEAD").slice(0, limit).map((e) => ({ id: e.id, orderId: e.orderId, eventType: e.eventType, version: e.version, attemptCount: e.attemptCount, failureCode: e.failureCode, updatedAt: e.updatedAt })) };
      }),
    retryOutbox: (id: string, reason: string) =>
      wait(() => {
        need("OUTBOX_RETRY");
        void reason;
        const e = s.outbox.find((x) => x.id === id);
        if (!e) throw notFound();
        if (e.status !== "DEAD") throw conflict("NOT_DEAD");
        if (e.failureCode !== "MIRROR_WRITE_FAILED" && e.failureCode !== "LEASE_ATTEMPTS_EXHAUSTED") throw conflict("NOT_RETRYABLE");
        e.status = "PENDING";
        audit("OUTBOX_RETRY", "OUTBOX_EVENT", e.id);
        return { id, status: "PENDING" as const };
      }),

    auditLogs: (q: AuditQuery) =>
      wait(() => {
        need("AUDIT_READ");
        const rows = s.audit.filter((a) => (!q.adminId || a.adminId === q.adminId) && (!q.targetId || a.targetId === q.targetId) && (!q.action || a.action === q.action));
        return page(rows, q.limit, q.offset);
      }),
    monitoring: () =>
      wait(() => {
        need("READ");
        return s.monitoring;
      }),
    accountControl: (adminId: string, action: "DEACTIVATE" | "REVOKE_SESSIONS", reason: AccountControlReason) =>
      wait(() => {
        const me = need("ADMIN_MANAGE");
        void reason;
        if (adminId === me.id) throw err(400, "VALIDATION_FAILED", "자기 계정은 제어할 수 없습니다.");
        const target = s.admins.find((a) => a.id === adminId);
        if (!target) throw notFound();
        audit(action === "DEACTIVATE" ? "ADMIN_DEACTIVATE" : "ADMIN_REVOKE_SESSIONS", "ADMIN", adminId);
        return { id: adminId, active: action !== "DEACTIVATE", revokedSessions: 1, changed: true };
      }),

    shows: () =>
      wait(() => ({
        items: [{ ...DEMO_SHOW, status: "PUBLISHED" as const, salesOpensAt: new Date(s.createdAt - 9 * 86_400_000).toISOString(), salesClosesAt: "2027-02-14T18:45:00+09:00" }],
      })),
    showSessions: (showId: string) =>
      wait(() => {
        if (showId !== DEMO_SHOW.id) throw notFound();
        return { items: s.sessions.map(catalogSession) };
      }),

    insights: () =>
      wait((): SalesInsights => {
        need("READ");
        const paid = s.orders.filter((o) => o.status === "PAID");
        let gross = BigInt(0);
        for (const p of s.payments) if (p.status === "SUCCEEDED" && p.approvedAmount) gross += BigInt(p.approvedAmount);
        let refunded = BigInt(0);
        for (const r of s.refunds) if (r.status === "COMPLETED") refunded += BigInt(r.totalAmount);
        const sessions = s.sessions.map((sess) => {
          const sold = sess.seats.filter((x) => x.status === "SOLD").length;
          return { sessionId: sess.id, soldSeats: sold, grossAmount: String(sold * DEMO_PRICE) };
        });
        return {
          asOf: iso(),
          paidOrders: paid.length,
          soldSeats: sessions.reduce((a, b) => a + b.soldSeats, 0),
          grossAmount: gross.toString(),
          refundedAmount: refunded.toString(),
          netAmount: (gross - refunded).toString(),
          sessions,
        };
      }),
  };
  return api;
}
