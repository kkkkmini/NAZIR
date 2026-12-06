/**
 * 데모 전용 운영 목표 경험(OpsApi) 구현 — 합성 저장소(DemoStore)만 바꾼다. 네트워크·실서버·DB와 무관.
 *
 * 화면에서 "성공처럼 보이기"만 하지 않도록, 모든 작업은 저장소의 좌석·주문·티켓·결제·환불·작업 기록을 함께 바꾸고
 * 화면은 그 결과를 다시 조회해 보여 준다. 규칙은 합의된 목표 정책(1차 검수) 기준이며 실서버 동작과 다를 수 있다:
 * - 환불: 환불 권한(REFUND_REQUEST)이 있으면 별도 승인 없이 처리, 수수료는 가상 예시 정책(공연 15일 전까지 무료).
 * - 좌석 차단·개방·이동: 사유 필수, 작업 기록에 회차·좌석·전후 상태·사유를 남긴다.
 * - 좌석 이동: 같은 회차·같은 가격, 판매 가능 좌석으로만, 발권 상태·환불 진행 없음인 티켓만.
 */
import { AdminApiError, type AdminMe } from "../api/client";
import type { ActivityQuery, ActivityRow, BookingDetail, BookingFlag, BookingQuery, BookingRow, BookingStateKey, OpsApi, OpsSummary, RefundOutcome, RefundQuote, ServiceItem, SessionSummary, SheetsStatus, TaskItem } from "../api/ops";
import type { AdminSeat, OrderDetail } from "../api/types";
import type { Capability } from "../model/permissions";
import { bookingState, quickTabOf } from "../model/booking";
import { CASE_TYPE } from "../model/labels";
import { DEMO_PRICE, DEMO_SHOW, type DemoAudit, type DemoOrder, type DemoPayment, type DemoRefund, type DemoSeat, type DemoSession, type DemoStore } from "./data";

export interface OpsContext {
  s: DemoStore;
  wait: <T>(fn: () => T) => Promise<T>;
  need: (cap: Capability) => AdminMe;
  now: () => number;
  iso: () => string;
  newId: () => string;
  adminSeat: (seat: DemoSeat) => AdminSeat;
  orderDetail: (o: DemoOrder) => OrderDetail;
  audit: (action: string, targetType: string, targetId: string, extra?: Partial<DemoAudit>) => void;
}

const DAY = 86_400_000;
const err = (status: number, code: string, message: string, reason?: string) => new AdminApiError(status, code, message, reason ? { reason } : {});
const conflict = (reason: string, message = "현재 상태에서는 처리할 수 없습니다.") => err(409, "INVALID_STATE_TRANSITION", message, reason);
const invalid = (message: string) => err(400, "VALIDATION_FAILED", message);
const digits = (v: string) => v.replace(/\D/g, "");

/** 날짜(YYYY-MM-DD, KST) */
function kstDate(iso: string): string {
  return new Date(new Date(iso).getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
}

export function buildOps(c: OpsContext): OpsApi {
  const { s } = c;
  const adminName = (id: string) => s.admins.find((a) => a.id === id)?.name ?? "알 수 없는 관리자";
  const sessionOf = (id: string) => s.sessions.find((x) => x.id === id)!;
  const sessionLabel = (id: string) => {
    const i = s.sessions.findIndex((x) => x.id === id);
    return i < 0 ? "" : `${i + 1}회`;
  };
  const findOrder = (id: string) => {
    const o = s.orders.find((x) => x.id === id);
    if (!o) throw err(404, "NOT_FOUND", "예매를 찾을 수 없습니다.");
    return o;
  };
  const paymentsOf = (o: DemoOrder) => s.payments.filter((p) => p.orderId === o.id);
  const refundsOf = (o: DemoOrder) => s.refunds.filter((r) => r.orderId === o.id);
  const openCasesOf = (o: DemoOrder) => s.cases.filter((x) => x.orderId === o.id && x.status !== "RESOLVED").map((x) => x.caseType);
  const primaryOf = (o: DemoOrder) => paymentsOf(o).find((p) => p.role === "PRIMARY" && p.status === "SUCCEEDED") ?? null;
  const inflight = (r: DemoRefund) => r.status === "REQUESTED" || r.status === "VERIFYING";
  const seatFor = (o: DemoOrder, itemId: string) => {
    const it = o.items.find((i) => i.id === itemId)!;
    return sessionOf(o.sessionId).seats.find((x) => x.id === it.sessionSeatId)!;
  };

  function excessBalance(p: DemoPayment): bigint {
    if (p.role !== "EXCESS" || p.status !== "SUCCEEDED") return BigInt(0);
    let used = BigInt(0);
    for (const r of s.refunds) if (r.paymentId === p.id && (inflight(r) || r.status === "COMPLETED")) used += BigInt(r.totalAmount);
    return BigInt(p.approvedAmount ?? "0") - used;
  }

  function flagsOf(o: DemoOrder): BookingFlag[] {
    const f: BookingFlag[] = [];
    if (paymentsOf(o).some((p) => excessBalance(p) > BigInt(0))) f.push("EXCESS_PAYMENT");
    if (refundsOf(o).some((r) => r.status === "FAILED")) f.push("REFUND_FAILED");
    if (o.moves.length) f.push("SEAT_CHANGED");
    if (o.status === "PAYMENT_UNKNOWN" && openCasesOf(o).includes("PAYMENT_UNKNOWN_PROLONGED")) f.push("PAYMENT_UNKNOWN_PROLONGED");
    return f;
  }

  function stateOf(o: DemoOrder): BookingStateKey {
    return bookingState(o.status, o.items, refundsOf(o), { payments: paymentsOf(o), openCases: openCasesOf(o) });
  }

  function row(o: DemoOrder): BookingRow {
    const active = o.items.filter((i) => i.ticketStatus !== "VOID");
    return {
      id: o.id,
      orderNumber: o.orderNumber,
      sessionId: o.sessionId,
      status: o.status,
      totalAmount: o.totalAmount,
      currency: o.currency,
      createdAt: o.createdAt,
      holdExpiresAt: o.holdExpiresAt,
      paidAt: o.paidAt,
      customerName: o.rawName,
      customerPhone: o.rawPhone,
      fullName: o.rawName,
      fullPhone: o.rawPhone,
      seatCount: o.items.length,
      activeSeatCount: o.status === "PAID" ? active.length : o.items.length,
      seatLabels: (o.status === "PAID" ? active : o.items).map((i) => i.seatLabel ?? ""),
      state: stateOf(o),
      flags: flagsOf(o),
    };
  }

  function quote(o: DemoOrder, itemIds: string[]): RefundQuote {
    const sess = sessionOf(o.sessionId);
    const daysBefore = Math.floor((new Date(sess.startsAt).getTime() - c.now()) / DAY);
    const items = o.items.filter((i) => itemIds.includes(i.id)).map((i) => ({ orderItemId: i.id, seatLabel: i.seatLabel ?? "", price: i.price }));
    const gross = items.reduce((a, i) => a + Number(i.price), 0);
    // 데모 가상 수수료(미확정 정책 예시): 15일 전까지 0%, 14~2일 전 10~30%, 전날 80%, 당일 불가.
    const rate = daysBefore >= 15 ? 0 : daysBefore >= 7 ? 0.1 : daysBefore >= 2 ? 0.3 : daysBefore >= 1 ? 0.8 : 1;
    const fee = Math.round(gross * rate);
    let blockedReason: string | null = null;
    if (daysBefore < 1) blockedReason = "공연 당일에는 환불할 수 없습니다(가상 정책).";
    if (o.status !== "PAID") blockedReason = "결제 완료된 예매만 취소·환불할 수 있습니다.";
    if (!primaryOf(o)) blockedReason = "정상 결제를 찾을 수 없습니다.";
    return {
      items,
      gross: String(gross),
      fee: String(fee),
      net: String(gross - fee),
      daysBefore,
      feeNote: rate === 0 ? `공연 ${daysBefore}일 전 — 무료 취소 기간(가상 정책 예시, 확정 전)` : `공연 ${daysBefore}일 전 — 가상 수수료 ${Math.round(rate * 100)}%(데모 예시, 확정 정책 아님)`,
      refundable: blockedReason === null && items.length > 0,
      blockedReason,
    };
  }

  /** 좌석 환불 정산: 티켓 무효, 좌석 반환(판매 가능), 결제 환불 누적, 작업 기록. */
  function settleSeatRefund(o: DemoOrder, r: DemoRefund, reason: string) {
    const me = c.need("REFUND_REQUEST");
    const labels: string[] = [];
    for (const it of o.items)
      if (r.itemIds.includes(it.id)) {
        it.ticketStatus = "VOID";
        const seat = seatFor(o, it.id);
        seat.status = "AVAILABLE";
        seat.reserve = false;
        labels.push(it.seatLabel ?? "");
      }
    r.status = "COMPLETED";
    r.verifiedAt = r.completedAt = c.iso();
    const p = s.payments.find((x) => x.id === r.paymentId)!;
    p.refundedAmount = String(BigInt(p.refundedAmount) + BigInt(r.totalAmount));
    if (o.items.every((i) => i.ticketStatus === "VOID")) o.logs.push({ id: c.newId(), fromStatus: o.status, toStatus: o.status, source: "ADMIN", createdAt: c.iso() });
    c.audit("REFUND_COMPLETE", "REFUND", r.id, { orderId: o.id, sessionId: o.sessionId, seatLabels: labels, before: "결제 완료", after: "환불 완료", reason });
    // 연결된 확인 필요 사안 정리
    for (const cs of s.cases) if (cs.refundId === r.id && cs.status !== "RESOLVED") Object.assign(cs, { status: "RESOLVED", resolvedAt: c.iso(), assignedAdminId: me.id, resolutionAction: "REFUND_COMPLETE" });
  }

  function summary(): OpsSummary {
    const sessions: SessionSummary[] = s.sessions.map((sess) => {
      let sold = 0,
        held = 0,
        available = 0,
        reserveClosed = 0,
        reserveOpened = 0,
        blocked = 0;
      for (const seat of sess.seats) {
        const v = c.adminSeat(seat);
        if (v.displayStatus === "SOLD") sold++;
        else if (v.displayStatus === "HELD") held++;
        else if (v.displayStatus === "AVAILABLE") available++;
        else if (seat.reserve) reserveClosed++;
        else blocked++;
      }
      // 개방한 예비 사석 = 원래 예비였던 좌석 중 지금 판매 대상인 좌석(데이터 생성 시 표시)
      reserveOpened = 29 - reserveClosed - sess.seats.filter((x) => x.status === "BLOCKED" && !x.reserve && x.wasReserve).length;
      return { sessionId: sess.id, startsAt: sess.startsAt, salesStatus: available + held === 0 ? "SOLD_OUT" : sess.salesStatus, total: sess.seats.length, sold, held, available, reserveClosed, reserveOpened: Math.max(0, reserveOpened), blocked, openSeats: sold + held + available };
    });
    const soldTickets = sessions.reduce((a, x) => a + x.sold, 0);
    const openSeats = sessions.reduce((a, x) => a + x.openSeats, 0);
    let approved = BigInt(0),
      refunded = BigInt(0),
      excessOut = BigInt(0);
    for (const p of s.payments) {
      if (p.status === "SUCCEEDED" && p.approvedAmount) approved += BigInt(p.approvedAmount);
      excessOut += excessBalance(p) > BigInt(0) && !s.refunds.some((r) => r.paymentId === p.id && inflight(r)) ? excessBalance(p) : BigInt(0);
    }
    for (const r of s.refunds) if (r.status === "COMPLETED") refunded += BigInt(r.totalAmount);

    // 처리 필요 업무 건수는 목록 필터와 같은 판정(예매 행의 state·flag)으로 센다 — 눌러 이동한 목록의 건수와 항상 같다.
    const rows = s.orders.map(row);
    const byState = (k: BookingStateKey) => rows.filter((r) => r.state === k).length;
    const byFlag = (f: BookingFlag) => rows.filter((r) => r.flags.includes(f)).length;
    // 예매에 연결된 사안은 위 항목으로 보인다. '기타'는 예매와 무관한 사안 + 환불 결과 확인 지연.
    const covered = new Set(["PAYMENT_UNKNOWN_PROLONGED", "EXCESS_PAYMENT", "UNFULFILLABLE_APPROVAL", "OUTBOX_DEAD", "AMOUNT_MISMATCH", "DISALLOWED_METHOD", "MERCHANT_ID_MISMATCH", "APPROVAL_EVIDENCE_INCOMPLETE"]);
    const other = s.cases.filter((x) => x.status !== "RESOLVED" && !covered.has(x.caseType)).length;
    const dead = s.outbox.filter((e) => e.status === "DEAD").length;
    const tasks: TaskItem[] = [
      { key: "REFUND_REQUESTED", label: "환불 요청", hint: "요청 내용을 확인하고 처리하세요", count: byState("REFUND_REQUESTED"), tone: "amber", href: "/admin/orders?state=REFUND_REQUESTED" },
      { key: "REFUND_FAILED", label: "환불 실패", hint: "결제사가 거절한 환불 — 같은 건을 다시 환불", count: byState("REFUND_FAILED"), tone: "red", href: "/admin/orders?state=REFUND_FAILED" },
      { key: "APPROVED_NOT_ISSUED", label: "결제 완료 후 티켓 발급 실패", hint: "결제됐지만 티켓이 없는 예매", count: byState("APPROVED_NOT_ISSUED"), tone: "red", href: "/admin/orders?state=APPROVED_NOT_ISSUED" },
      { key: "NEEDS_REVIEW", label: "별도 검토 필요", hint: "금액 불일치 등 자동 확정이 멈춘 예매", count: byState("NEEDS_REVIEW"), tone: "red", href: "/admin/orders?state=NEEDS_REVIEW" },
      { key: "PAYMENT_UNKNOWN_PROLONGED", label: "결제 결과 미확정 지연", hint: "자동 확인이 30분 넘게 결론을 못 낸 결제", count: byFlag("PAYMENT_UNKNOWN_PROLONGED"), tone: "amber", href: "/admin/orders?flag=PAYMENT_UNKNOWN_PROLONGED" },
      { key: "EXCESS_PAYMENT", label: "중복·초과 결제 환불", hint: "환불하지 않은 중복 결제 금액이 남은 예매", count: byFlag("EXCESS_PAYMENT"), tone: "red", href: "/admin/orders?flag=EXCESS_PAYMENT" },
      { key: "SHEETS_FAILED", label: "Google Sheets 전송 실패", hint: "명단에 반영되지 않은 예매가 있습니다", count: dead, tone: "amber", href: "/admin/sheets" },
      { key: "OTHER_CASES", label: "기타 확인 필요", hint: "예매에 연결되지 않은 알림·환불 결과 확인 지연", count: other, tone: "gray", href: "/admin/review-cases" },
    ];
    const urgent = s.cases
      // 예매에 연결된 사안은 위 업무(상태별 건수)로 이미 보이므로, 긴급 항목은 예매와 무관한 중대 사안만(중복 표시 방지).
      .filter((x) => x.status !== "RESOLVED" && x.severity === "CRITICAL" && !x.orderId)
      .map((x) => ({ title: CASE_TYPE[x.caseType] ?? x.caseType, detail: "연결 예매 없음", href: `/admin/review-cases/${x.id}` }));

    const today = kstDate(c.iso());
    const keys: string[] = [];
    for (let i = 13; i >= 0; i--) keys.push(kstDate(new Date(new Date(`${today}T12:00:00+09:00`).getTime() - i * DAY).toISOString()));
    const tickets = new Map(keys.map((k) => [k, 0]));
    const delta = new Map(keys.map((k) => [k, 0]));
    for (const o of s.orders)
      if (o.paidAt && o.status === "PAID") {
        const k = kstDate(o.paidAt);
        if (tickets.has(k)) {
          tickets.set(k, tickets.get(k)! + o.items.length);
          delta.set(k, delta.get(k)! + o.items.reduce((a, it) => a + Number(it.price), 0));
        }
      }
    for (const r of s.refunds)
      if (r.status === "COMPLETED" && r.refundType === "SEAT" && r.completedAt) {
        const k = kstDate(r.completedAt);
        const o = s.orders.find((x) => x.id === r.orderId);
        const value = o ? o.items.filter((it) => r.itemIds.includes(it.id)).reduce((a, it) => a + Number(it.price), 0) : 0;
        if (delta.has(k)) delta.set(k, delta.get(k)! - value);
      }
    // 누적 판매액은 현재 값에서 거꾸로 계산한다 → 오늘 끝 값이 ticketSales와 항상 같다.
    const days: OpsSummary["trend"] = [];
    let end = soldTickets * DEMO_PRICE;
    for (let i = keys.length - 1; i >= 0; i--) {
      days.unshift({ date: keys[i], tickets: tickets.get(keys[i])!, salesDelta: String(delta.get(keys[i])!), cumulative: String(end) });
      end -= delta.get(keys[i])!;
    }
    const recent = s.orders
      .filter((o) => o.status === "PAID")
      .slice()
      .sort((a, b) => (b.paidAt ?? "").localeCompare(a.paidAt ?? ""))
      .slice(0, 5)
      .map((o) => ({ id: o.id, orderNumber: o.orderNumber, name: o.rawName, seats: o.items.length, amount: o.totalAmount, at: o.paidAt!, sessionId: o.sessionId }));

    return {
      asOf: c.iso(),
      show: { title: DEMO_SHOW.title, venue: DEMO_SHOW.venue.name, firstStartsAt: s.sessions[0].startsAt, lastStartsAt: s.sessions[s.sessions.length - 1].startsAt, salesStatus: "ON_SALE" },
      soldTickets,
      openSeats,
      ticketSales: String(soldTickets * DEMO_PRICE),
      approvedTotal: approved.toString(),
      refundedTotal: refunded.toString(),
      netPaid: (approved - refunded).toString(),
      excessOutstanding: excessOut.toString(),
      sessions,
      tasks,
      urgent,
      trend: days,
      todaySales: days[days.length - 1].salesDelta,
      recent,
      services: services(),
    };
  }

  function services(): ServiceItem[] {
    const unknown = s.payments.filter((p) => p.status === "UNKNOWN").length;
    const dead = s.outbox.filter((e) => e.status === "DEAD").length;
    const report = s.monitoring.reports[0];
    return [
      { key: "BOOKING", label: "예매 시스템", state: "OK", detail: "좌석 점유 만료 처리가 1분 전에 정상 실행됐습니다." },
      { key: "PAYMENT", label: "결제 시스템", state: unknown ? "WARN" : "OK", detail: unknown ? `결과를 확정하지 못한 결제 ${unknown}건 — 자동 확인 중` : "최근 결제 승인·재조회 정상" },
      { key: "DATA", label: "데이터 정합성", state: report && report.matchedLedgerRows === report.reportEntries ? "OK" : "UNKNOWN", detail: report ? `최근 대사 ${report.reportEntries}건 중 ${report.matchedLedgerRows}건 일치` : "대사 결과 없음" },
      { key: "SHEETS", label: "Google Sheets 연동", state: dead ? "WARN" : "OK", detail: dead ? `전송 실패 ${dead}건 — 명단 일부가 최신이 아닙니다` : "최근 전송 정상" },
    ];
  }

  function activityRow(a: DemoAudit): ActivityRow {
    const o = a.orderId ? s.orders.find((x) => x.id === a.orderId) : null;
    const sessionId = a.sessionId ?? o?.sessionId ?? null;
    const parts = [sessionId ? sessionLabel(sessionId) : null, a.seatLabels?.length ? a.seatLabels.join(", ") : null, o?.orderNumber ?? null].filter(Boolean);
    return {
      id: a.id,
      at: a.createdAt,
      adminId: a.adminId ?? "",
      adminName: a.adminId ? adminName(a.adminId) : "시스템",
      action: a.action,
      target: parts.length ? parts.join(" · ") : a.targetType === "ADMIN" && a.targetId ? adminName(a.targetId) : "—",
      sessionId,
      orderId: o?.id ?? null,
      orderNumber: o?.orderNumber ?? null,
      seatLabels: a.seatLabels ?? [],
      before: a.before ?? null,
      after: a.after ?? null,
      reason: a.reason ?? null,
      result: a.result ?? "SUCCESS",
    };
  }

  const idem = new Map<string, unknown>();
  const once = <T>(key: string, fn: () => T): T => {
    if (idem.has(key)) return idem.get(key) as T;
    const v = fn();
    idem.set(key, v);
    return v;
  };
  const needReason = (reason: string) => {
    const r = reason.trim();
    if (r.length < 2) throw invalid("사유를 2자 이상 입력하세요.");
    if (r.length > 200) throw invalid("사유는 200자 이내로 입력하세요.");
    return r;
  };

  return {
    summary: () =>
      c.wait(() => {
        c.need("READ");
        return summary();
      }),

    searchBookings: (q: BookingQuery) =>
      c.wait(() => {
        c.need("READ");
        const text = (q.q ?? "").trim();
        const d = digits(text);
        const rows = s.orders
          .filter((o) => {
            if (q.sessionId && o.sessionId !== q.sessionId) return false;
            if (text) {
              const hit = o.orderNumber.toLowerCase().includes(text.toLowerCase()) || o.rawName.includes(text) || (d.length >= 4 && digits(o.rawPhone).includes(d));
              if (!hit) return false;
            }
            const day = kstDate(o.createdAt);
            if (q.from && day < q.from) return false;
            if (q.to && day > q.to) return false;
            return true;
          })
          .map(row)
          .filter((r) => (!q.state || r.state === q.state) && (!q.flag || r.flags.includes(q.flag)) && (!q.tab || quickTabOf(r.state, r.flags) === q.tab))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        const offset = q.offset ?? 0;
        const limit = q.limit ?? 50;
        return { items: rows.slice(offset, offset + limit), total: rows.length };
      }),

    booking: (id: string) =>
      c.wait((): BookingDetail => {
        c.need("READ");
        const o = findOrder(id);
        const refundItems: Record<string, string[]> = {};
        const refundFailures: Record<string, string> = {};
        for (const r of refundsOf(o)) {
          refundItems[r.id] = r.itemIds;
          if (r.failure) refundFailures[r.id] = r.failure;
        }
        return {
          ...c.orderDetail(o),
          customerName: o.rawName,
          customerPhone: o.rawPhone,
          fullName: o.rawName,
          fullPhone: o.rawPhone,
          state: stateOf(o),
          flags: flagsOf(o),
          moves: o.moves.map((m) => ({ id: m.id, orderItemId: m.orderItemId, fromLabel: m.fromLabel, toLabel: m.toLabel, reason: m.reason, adminName: adminName(m.adminId), at: m.at })),
          refundItems,
          refundFailures,
          openCases: openCasesOf(o),
        };
      }),

    refundQuote: (orderId: string, itemIds: string[]) =>
      c.wait(() => {
        c.need("READ");
        return quote(findOrder(orderId), itemIds);
      }),

    refundSeats: (orderId, body, key) =>
      c.wait(() =>
        once(`seat:${key}`, (): RefundOutcome => {
          c.need("REFUND_REQUEST");
          const reason = needReason(body.reason);
          const o = findOrder(orderId);
          if (!body.itemIds.length) throw invalid("취소할 좌석을 선택하세요.");
          for (const itemId of body.itemIds) {
            const it = o.items.find((i) => i.id === itemId);
            if (!it) throw invalid("이 예매에 없는 좌석입니다.");
            if (it.ticketStatus !== "ISSUED") throw conflict("SEAT_NOT_ELIGIBLE", `${it.seatLabel}은(는) 취소할 수 없는 티켓입니다.`);
            if (refundsOf(o).some((r) => inflight(r) && r.itemIds.includes(itemId))) throw conflict("ITEM_ALREADY_REFUNDING", `${it.seatLabel}은(는) 이미 환불 진행 중입니다.`);
            // 실패한 환불 건이 있는 좌석은 새 환불을 만들지 않고 그 건을 다시 처리한다(이중 환불 방지).
            if (refundsOf(o).some((r) => r.status === "FAILED" && r.itemIds.includes(itemId))) throw conflict("ITEM_REFUND_FAILED", `${it.seatLabel}은(는) 실패한 환불 건이 있습니다. 그 건을 다시 처리하세요.`);
          }
          const qt = quote(o, body.itemIds);
          if (!qt.refundable) throw conflict("NOT_REFUNDABLE", qt.blockedReason ?? "환불할 수 없습니다.");
          const p = primaryOf(o)!;
          const r: DemoRefund = {
            id: c.newId(),
            orderId: o.id,
            paymentId: p.id,
            refundType: "SEAT",
            totalAmount: qt.net,
            status: "REQUESTED",
            provider: p.provider,
            verifiedAt: null,
            completedAt: null,
            createdAt: c.iso(),
            itemIds: [...body.itemIds],
            intake: true,
            approved: true,
            pgExecuted: true,
            providerRefundId: `demo_cancel_${c.newId().slice(-6)}`,
            candidates: [],
            evidenceMatched: true,
            reason,
          };
          s.refunds.unshift(r);
          settleSeatRefund(o, r, reason);
          return { refundId: r.id, status: "COMPLETED", amount: r.totalAmount, message: `${body.itemIds.length}석 환불이 완료됐습니다(데모 — 실제 결제 취소 없음).` };
        }),
      ),

    refundExcess: (paymentId, reason, key) =>
      c.wait(() =>
        once(`excess:${key}`, (): RefundOutcome => {
          c.need("REFUND_REQUEST");
          const why = needReason(reason);
          const p = s.payments.find((x) => x.id === paymentId);
          if (!p) throw err(404, "NOT_FOUND", "결제를 찾을 수 없습니다.");
          // 실패한 반환 건이 있으면 새 반환을 만들지 않는다(PG에서 실제 취소됐을 수 있음 — 같은 건을 다시 처리).
          if (s.refunds.some((r) => r.paymentId === p.id && r.status === "FAILED")) throw conflict("EXCESS_REFUND_FAILED", "실패한 환불 건이 있습니다. 새 환불 대신 그 건을 다시 환불하세요.");
          const bal = excessBalance(p);
          if (bal <= BigInt(0)) throw conflict("NOTHING_TO_RETURN", "환불할 중복 결제 금액이 없습니다.");
          const o = findOrder(p.orderId);
          const r: DemoRefund = { id: c.newId(), orderId: o.id, paymentId: p.id, refundType: "PAYMENT_EXCESS", totalAmount: bal.toString(), status: "COMPLETED", provider: p.provider, verifiedAt: c.iso(), completedAt: c.iso(), createdAt: c.iso(), itemIds: [], intake: true, approved: true, pgExecuted: true, providerRefundId: `demo_cancel_${c.newId().slice(-6)}`, candidates: [], evidenceMatched: true, reason: why };
          s.refunds.unshift(r);
          p.refundedAmount = String(BigInt(p.refundedAmount) + bal);
          for (const cs of s.cases) if (cs.paymentId === p.id && cs.status !== "RESOLVED") Object.assign(cs, { status: "RESOLVED", resolvedAt: c.iso(), resolutionAction: "CREATE_EXCESS_REFUND_REQUEST" });
          c.audit("REFUND_COMPLETE", "REFUND", r.id, { orderId: o.id, sessionId: o.sessionId, before: "중복 결제", after: "환불 완료", reason: why });
          return { refundId: r.id, status: "COMPLETED", amount: r.totalAmount, message: "중복·초과 결제 금액을 환불했습니다(데모 — 실제 결제 취소 없음)." };
        }),
      ),

    processRefund: (refundId, reason) =>
      c.wait((): RefundOutcome => {
        c.need("REFUND_REQUEST");
        const why = needReason(reason);
        const r = s.refunds.find((x) => x.id === refundId);
        if (!r) throw err(404, "NOT_FOUND", "환불을 찾을 수 없습니다.");
        if (r.status === "COMPLETED") return { refundId, status: "COMPLETED", amount: r.totalAmount, message: "이미 완료된 환불입니다." };
        // 상태 확인 중인 환불은 실행하지 않는다(이중 취소 방지) — verifyRefund로만 결과를 확인한다.
        if (r.status === "VERIFYING") throw conflict("REFUND_VERIFYING", "환불 상태를 확인하는 중입니다. 다시 실행하지 말고 ‘환불 상태 확인’을 사용하세요.");
        if (!(r.status === "REQUESTED" || r.status === "FAILED")) throw conflict(r.status);
        const o = findOrder(r.orderId);
        if (r.refundType === "PAYMENT_EXCESS") {
          r.status = "COMPLETED";
          r.completedAt = r.verifiedAt = c.iso();
          const p = s.payments.find((x) => x.id === r.paymentId)!;
          p.refundedAmount = String(BigInt(p.refundedAmount) + BigInt(r.totalAmount));
          c.audit("REFUND_COMPLETE", "REFUND", r.id, { orderId: o.id, sessionId: o.sessionId, before: "환불 요청", after: "환불 완료", reason: why });
        } else {
          r.failure = undefined;
          settleSeatRefund(o, r, why);
        }
        return { refundId, status: "COMPLETED", amount: r.totalAmount, message: "환불을 실행했습니다(데모 — 실제 결제 취소 없음)." };
      }),

    verifyRefund: (refundId) =>
      c.wait((): RefundOutcome => {
        c.need("REFUND_REQUEST");
        const r = s.refunds.find((x) => x.id === refundId);
        if (!r) throw err(404, "NOT_FOUND", "환불을 찾을 수 없습니다.");
        if (r.status === "COMPLETED") return { refundId, status: "COMPLETED", amount: r.totalAmount, message: "이미 환불이 완료되었습니다." };
        if (r.status !== "VERIFYING") throw conflict(r.status, "상태 확인 대상이 아닙니다.");
        // 데모 시나리오: 결제사 조회 결과 '취소 완료'. 결제 취소를 다시 실행하지 않고 기록만 완료로 맞춘다.
        const o = findOrder(r.orderId);
        if (r.refundType === "PAYMENT_EXCESS") {
          r.status = "COMPLETED";
          r.completedAt = r.verifiedAt = c.iso();
          const p = s.payments.find((x) => x.id === r.paymentId)!;
          p.refundedAmount = String(BigInt(p.refundedAmount) + BigInt(r.totalAmount));
          c.audit("REFUND_COMPLETE", "REFUND", r.id, { orderId: o.id, sessionId: o.sessionId, before: "환불 상태 확인 중", after: "환불 완료", reason: "환불 상태 확인" });
        } else settleSeatRefund(o, r, "환불 상태 확인");
        return { refundId, status: "COMPLETED", amount: r.totalAmount, message: "결제사 확인 결과 환불이 완료되었습니다(데모)." };
      }),

    changeSeat: (seatId, op, reason) =>
      c.wait(() => {
        c.need(op === "BLOCK" ? "SEAT_BLOCK" : "SEAT_UNBLOCK");
        const why = needReason(reason);
        let found: { sess: DemoSession; seat: DemoSeat } | null = null;
        for (const sess of s.sessions) {
          const seat = sess.seats.find((x) => x.id === seatId);
          if (seat) found = { sess, seat };
        }
        if (!found) throw err(404, "NOT_FOUND", "좌석을 찾을 수 없습니다.");
        const { sess, seat } = found;
        const label = `${seat.row}열 ${seat.number}번`;
        const before = seat.status === "SOLD" ? "판매 완료" : seat.status === "BLOCKED" ? (seat.reserve ? "예비 사석" : "운영 차단") : "판매 가능";
        const fail = (code: string, msg: string) => {
          c.audit(op === "BLOCK" ? "SEAT_BLOCK" : "SEAT_UNBLOCK", "SESSION_SEAT", seat.id, { sessionId: sess.id, seatLabels: [label], before, after: before, reason: why, result: "FAILED" });
          return conflict(code, msg);
        };
        if (seat.status === "SOLD") throw fail("SOLD", `${label}은(는) 판매 완료 좌석입니다.`);
        if (seat.hold) throw fail("LIVE_HOLD", `${label}은(는) 고객이 결제 중인 좌석입니다.`);
        const to = op === "BLOCK" ? "BLOCKED" : "AVAILABLE";
        if (seat.status === to) return { changed: false };
        const wasReserve = seat.reserve;
        seat.status = to;
        if (op === "UNBLOCK") {
          if (wasReserve) seat.wasReserve = true;
          seat.reserve = false;
        }
        c.audit(op === "BLOCK" ? "SEAT_BLOCK" : wasReserve ? "RESERVE_RELEASE" : "SEAT_UNBLOCK", "SESSION_SEAT", seat.id, { sessionId: sess.id, seatLabels: [label], before, after: op === "BLOCK" ? "운영 차단" : "판매 가능", reason: why });
        return { changed: true };
      }),

    seatOwner: (seatId) =>
      c.wait(() => {
        c.need("READ");
        for (const o of s.orders) {
          if (o.status !== "PAID") continue;
          const it = o.items.find((i) => i.sessionSeatId === seatId && i.ticketStatus !== "VOID");
          if (!it) continue;
          const refunding = refundsOf(o).some((r) => inflight(r) && r.itemIds.includes(it.id));
          const reason = it.ticketStatus !== "ISSUED" ? "사용 완료·무효 티켓은 이동할 수 없습니다." : refunding ? "환불이 진행 중인 좌석은 이동할 수 없습니다." : null;
          return { orderId: o.id, orderNumber: o.orderNumber, orderItemId: it.id, name: o.rawName, seatLabel: it.seatLabel ?? "", ticketStatus: it.ticketStatus, movable: reason === null, reason };
        }
        return null;
      }),

    moveSeat: (body, key) =>
      c.wait(() =>
        once(`move:${key}`, () => {
          const me = c.need("SEAT_BLOCK");
          const why = needReason(body.reason);
          const o = s.orders.find((x) => x.items.some((i) => i.id === body.orderItemId));
          if (!o) throw err(404, "NOT_FOUND", "예매 좌석을 찾을 수 없습니다.");
          const it = o.items.find((i) => i.id === body.orderItemId)!;
          if (o.status !== "PAID") throw conflict("ORDER_NOT_PAID", "결제 완료된 예매만 좌석을 바꿀 수 있습니다.");
          if (it.ticketStatus !== "ISSUED") throw conflict("TICKET_NOT_MOVABLE", "사용 완료·무효 티켓은 이동할 수 없습니다.");
          if (refundsOf(o).some((r) => inflight(r) && r.itemIds.includes(it.id))) throw conflict("REFUND_IN_PROGRESS", "환불이 진행 중인 좌석은 이동할 수 없습니다.");
          const sess = sessionOf(o.sessionId);
          const to = sess.seats.find((x) => x.id === body.toSeatId);
          if (!to) throw conflict("OTHER_SESSION", "같은 회차의 좌석으로만 이동할 수 있습니다.");
          if (to.status === "SOLD") throw conflict("TARGET_SOLD", "이미 판매된 좌석입니다.");
          if (to.hold) throw conflict("TARGET_HELD", "다른 고객이 결제 중인 좌석입니다.");
          if (to.status === "BLOCKED") throw conflict("TARGET_BLOCKED", to.reserve ? "개방하지 않은 예비 사석입니다. 먼저 사유와 함께 개방하세요." : "운영 차단된 좌석입니다.");
          if (String(DEMO_PRICE) !== it.price) throw conflict("PRICE_MISMATCH", "같은 가격의 좌석으로만 이동할 수 있습니다.");
          const from = sess.seats.find((x) => x.id === it.sessionSeatId)!;
          const fromLabel = it.seatLabel ?? "";
          const toLabel = `${to.row}열 ${to.number}번`;
          from.status = "AVAILABLE";
          to.status = "SOLD";
          const n = o.moves.filter((m) => m.orderItemId === it.id).length + 1;
          const baseTicket = (it.ticketNumber ?? "T-DEMO").replace(/-R\d+$/, "");
          Object.assign(it, { sessionSeatId: to.id, svgSeatId: to.key, seatLabel: toLabel, ticketNumber: `${baseTicket}-R${n}` });
          o.moves.push({ id: c.newId(), orderItemId: it.id, fromLabel, toLabel, reason: why, adminId: me.id, at: c.iso() });
          c.audit("SEAT_MOVE", "ORDER_ITEM", it.id, { orderId: o.id, sessionId: sess.id, seatLabels: [fromLabel, toLabel], before: fromLabel, after: toLabel, reason: why });
          return { orderId: o.id, orderNumber: o.orderNumber, from: fromLabel, to: toLabel, ticketNumber: it.ticketNumber! };
        }),
      ),

    activity: (q: ActivityQuery) =>
      c.wait(() => {
        c.need("AUDIT_READ");
        const text = (q.q ?? "").trim().toLowerCase();
        const rows = s.audit
          .map(activityRow)
          .filter((r) => {
            if (q.adminId && r.adminId !== q.adminId) return false;
            if (q.action && r.action !== q.action) return false;
            const day = kstDate(r.at);
            if (q.from && day < q.from) return false;
            if (q.to && day > q.to) return false;
            if (!text) return true;
            const compact = text.replace(/\s/g, "");
            return r.adminName.toLowerCase().includes(text) || (r.orderNumber ?? "").toLowerCase().includes(text) || r.seatLabels.some((l) => l.replace(/\s/g, "").includes(compact)) || r.target.toLowerCase().includes(text) || (r.reason ?? "").toLowerCase().includes(text);
          })
          .sort((a, b) => b.at.localeCompare(a.at));
        const offset = q.offset ?? 0;
        const limit = q.limit ?? 50;
        return { items: rows.slice(offset, offset + limit), total: rows.length };
      }),

    admins: () =>
      c.wait(() => {
        c.need("READ");
        return s.admins.map((a) => ({ id: a.id, name: a.name, email: a.email, role: a.role, active: a.active, mfaEnrolled: a.mfaEnrolled, lastLoginAt: s.audit.find((x) => x.adminId === a.id && x.action === "ADMIN_LOGIN")?.createdAt ?? null }));
      }),

    sheets: () =>
      c.wait((): SheetsStatus => {
        c.need("READ");
        const dead = s.outbox.filter((e) => e.status === "DEAD");
        const pending = s.outbox.filter((e) => e.status === "PENDING").length;
        const paid = s.orders.filter((o) => o.status === "PAID").length;
        return {
          state: dead.length ? "WARN" : "OK",
          lastSyncedAt: new Date(c.now() - 2 * 60_000).toISOString(),
          synced: paid - dead.length - pending,
          pending,
          failed: dead.length,
          sheetLabel: "나지르 예매자 명단(데모 시트)",
          failures: dead.map((e) => ({ id: e.id, orderNumber: s.orders.find((o) => o.id === e.orderId)?.orderNumber ?? null, event: e.eventType, failureCode: e.failureCode, at: e.updatedAt, retryable: e.failureCode === "MIRROR_WRITE_FAILED" || e.failureCode === "LEASE_ATTEMPTS_EXHAUSTED" })),
        };
      }),
  };
}
