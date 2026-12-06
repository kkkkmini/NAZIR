/**
 * /admin/demo 전용 합성 데이터 — 실제 고객·결제·운영 DB와 무관하다.
 *
 * 기준(검수용, 운영 승인 전 Track B 초안): 창작 뮤지컬 나지르 · 루미나아트홀 · 번호석 200석(일반 판매 후보 171 / 예비 사석 29,
 * 보조석 16 제외) · 전석 40,000원 · 6회차(2027-02-12 16:00·20:00, 02-13 15:00·19:00, 02-14 15:00·19:00 KST).
 * 좌석 위치는 Track B 워크북 좌표(A-1과 같은 원본)만 쓴다. 고객 이름·전화번호·주문번호·결제 키는 모두 만들어 낸 값이며,
 * 주문번호는 DEMO-, 결제·환불 키는 demo_ 로 시작하고 전화번호 가운데 자리는 0000이다.
 *
 * 결정적(seed 고정): 같은 시각 기준이면 항상 같은 데이터가 만들어진다. 시각은 생성 시점(now) 기준 상대값이다.
 */
import type { AuditRow, DeadOutboxRow, MonitoringData, OrderItem, OrderRow, PaymentRow, RefundRow, ReviewCaseRow, StatusLog } from "../api/types";
import { LUMINA_SEATS } from "@/components/venue/lumina-seats.generated";
import { DEMO_RESERVE_KEYS } from "./reserve-plan.generated";

export const DEMO_PRICE = 40000;
export const DEMO_SHOW = {
  id: "d0000000-0000-4000-8000-000000000001",
  slug: "nazir",
  title: "창작 뮤지컬 나지르",
  venue: { name: "루미나아트홀", address: "서울 종로구 대학로8가길 52, 3층", timezone: "Asia/Seoul" },
};
export const DEMO_LAYOUT_VERSION = "lumina-final_250407-basic";

export const DEMO_SESSION_STARTS = [
  "2027-02-12T16:00:00+09:00",
  "2027-02-12T20:00:00+09:00",
  "2027-02-13T15:00:00+09:00",
  "2027-02-13T19:00:00+09:00",
  "2027-02-14T15:00:00+09:00",
  "2027-02-14T19:00:00+09:00",
] as const;

export interface DemoSeat {
  id: string;
  key: string;
  row: string;
  number: string;
  status: "AVAILABLE" | "SOLD" | "BLOCKED";
  reserve: boolean;
  /** 예비 사석이었다가 개방된 좌석(데모 집계용) */
  wasReserve?: boolean;
  hold: { status: "ACTIVE" | "CONFIRMING"; expiresAt: number; orderId: string } | null;
}

export interface DemoSession {
  id: string;
  key: string;
  startsAt: string;
  endsAt: string;
  salesStatus: "ON_SALE" | "PAUSED" | "CLOSED";
  seats: DemoSeat[];
}

export interface DemoOrder extends OrderRow {
  /** 관리자 좌석 이동 이력(데모 목표 기능) */
  moves: { id: string; orderItemId: string; fromLabel: string; toLabel: string; reason: string; adminId: string; at: string }[];
  items: OrderItem[];
  logs: StatusLog[];
  rawName: string;
  rawPhone: string;
}

export interface DemoPayment extends PaymentRow {
  logs: StatusLog[];
  providerPaymentId: string | null;
}

export interface DemoRefund extends RefundRow {
  /** 처리 실패 사유(환불 실패 시나리오) */
  failure?: string;
  reason?: string;
  itemIds: string[];
  intake: boolean;
  approved: boolean;
  pgExecuted: boolean;
  providerRefundId: string | null;
  /** PG 조회로 찾았다고 가정한 취소 거래 후보(검증 시연용). */
  candidates: string[];
  evidenceMatched: boolean;
}

export interface DemoAdmin {
  id: string;
  name: string;
  role: "STAFF" | "SUPER_ADMIN";
  email: string;
  active: boolean;
  mfaEnrolled: boolean;
}

/** 작업 기록(감사 로그) — 데모는 서버 감사 행에 업무 정보(회차·좌석·예매번호·전후 상태·사유)를 더해 둔다(BE-29 요청 형태). */
export interface DemoAudit extends AuditRow {
  sessionId?: string | null;
  orderId?: string | null;
  seatLabels?: string[];
  before?: string | null;
  after?: string | null;
  reason?: string | null;
  result?: "SUCCESS" | "FAILED";
}

export interface DemoStore {
  createdAt: number;
  sessions: DemoSession[];
  orders: DemoOrder[];
  payments: DemoPayment[];
  refunds: DemoRefund[];
  cases: ReviewCaseRow[];
  outbox: (DeadOutboxRow & { status: "DEAD" | "PENDING" })[];
  audit: DemoAudit[];
  monitoring: MonitoringData;
  admins: DemoAdmin[];
  seq: { order: number; id: number };
}

/* ───────── 결정적 난수·식별자 ───────── */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 데모 UUID: 형식은 v4와 같지만 앞자리를 d로 고정해 실데이터와 섞이지 않게 한다. */
export function demoUuid(n: number, kind: number): string {
  const h = (n >>> 0).toString(16).padStart(8, "0");
  const k = (kind >>> 0).toString(16).padStart(4, "0");
  return `d${h.slice(1)}-${k}-4000-8000-${h}${k}`;
}

const SURNAMES = ["김", "이", "박", "최", "정", "강", "조", "윤", "장", "임", "한", "오", "서", "신", "권", "황", "안", "송", "류", "홍"];
const GIVEN = ["하늘", "서연", "민준", "지우", "도윤", "하은", "시우", "수아", "예준", "지아", "주원", "윤서", "건우", "채원", "현우", "다은", "우진", "소율", "준서", "나린", "태오", "가온", "이안", "로하"];

export function maskName(v: string): string {
  const c = [...v.trim()];
  return c[0] + "*".repeat(Math.max(1, c.length - 1));
}
export function maskPhone(v: string): string {
  const d = v.replace(/\D/g, "");
  return "*".repeat(d.length - 4) + d.slice(-4);
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export const DEMO_ADMINS: DemoAdmin[] = [
  { id: demoUuid(1, 0xad), name: "김총괄(데모)", role: "SUPER_ADMIN", email: "lead@demo.invalid", active: true, mfaEnrolled: true },
  { id: demoUuid(2, 0xad), name: "이운영(데모)", role: "STAFF", email: "ops@demo.invalid", active: true, mfaEnrolled: true },
  { id: demoUuid(3, 0xad), name: "박현장(데모)", role: "STAFF", email: "floor@demo.invalid", active: true, mfaEnrolled: false },
];

/** 회차별 시나리오: 판매 완료 목표(일반석 기준), 개방한 예비 사석, 기타 차단 좌석, 점유. */
const PLAN: { sold: number; releaseReserve: string[]; extraBlock: string[] }[] = [
  { sold: 163, releaseReserve: [], extraBlock: [] }, // S01 매진 임박(잔여 소수 + 점유)
  { sold: 121, releaseReserve: [], extraBlock: ["seat-e-01", "seat-f-01"] }, // S02 일부 기타 차단
  { sold: 146, releaseReserve: [], extraBlock: ["seat-j-13", "seat-j-14"] }, // S03
  { sold: 171, releaseReserve: ["seat-a-01", "seat-a-02", "seat-a-15", "seat-a-16"], extraBlock: [] }, // S04 사석 일부 개방 후 매진 임박
  { sold: 92, releaseReserve: [], extraBlock: [] }, // S05
  { sold: 67, releaseReserve: [], extraBlock: [] }, // S06
];

export function createDemoStore(now: number = Date.now()): DemoStore {
  const rnd = mulberry32(20270212);
  let idSeq = 100;
  const nextId = (kind: number) => demoUuid(++idSeq, kind);
  let orderSeq = 0;
  const reserve = new Set(DEMO_RESERVE_KEYS);
  const admins = DEMO_ADMINS;
  const [superAdmin, staff, staff2] = admins;
  const audit: DemoAudit[] = [];
  const addAudit = (adminId: string, action: string, targetType: string, targetId: string, at: number, extra: Partial<DemoAudit> = {}) =>
    audit.push({ id: nextId(0xa0), adminId, action, targetType, targetId, createdAt: new Date(at).toISOString(), result: "SUCCESS", ...extra });

  const sessions: DemoSession[] = DEMO_SESSION_STARTS.map((startsAt, i) => {
    const start = new Date(startsAt).getTime();
    return {
      id: demoUuid(i + 1, 0x5e),
      key: `S0${i + 1}`,
      startsAt: new Date(start).toISOString(),
      endsAt: new Date(start + 110 * MIN).toISOString(),
      salesStatus: "ON_SALE",
      seats: LUMINA_SEATS.map(([key, row, number], j) => ({
        id: demoUuid((i + 1) * 1000 + j, 0x55),
        key,
        row,
        number,
        status: reserve.has(key) ? "BLOCKED" : "AVAILABLE",
        reserve: reserve.has(key),
        hold: null,
      })),
    };
  });

  const orders: DemoOrder[] = [];
  const payments: DemoPayment[] = [];
  const salesStart = now - 9 * DAY;

  function person() {
    const name = SURNAMES[Math.floor(rnd() * SURNAMES.length)] + GIVEN[Math.floor(rnd() * GIVEN.length)];
    const phone = `010-0000-${String(1000 + Math.floor(rnd() * 9000))}`;
    return { name, phone };
  }

  function makeOrder(session: DemoSession, seats: DemoSeat[], status: OrderRow["status"], createdAt: number, opts: { method?: "CARD" | "EASY_PAY"; payment?: PaymentRow["status"] | null } = {}): DemoOrder {
    const p = person();
    const id = nextId(0x0d);
    orderSeq += 1;
    const paid = status === "PAID" || status === "REVIEW_REQUIRED";
    const total = String(seats.length * DEMO_PRICE);
    const items: OrderItem[] = seats.map((s, k) => {
      const sold = status === "PAID";
      return {
        id: nextId(0x17),
        sessionSeatId: s.id,
        price: String(DEMO_PRICE),
        seatLabel: `${s.row}열 ${s.number}번`,
        svgSeatId: s.key,
        holdStatus: sold ? "CONVERTED" : status === "PENDING" ? "ACTIVE" : status === "PAYMENT_UNKNOWN" ? "CONFIRMING" : status === "REVIEW_REQUIRED" ? "EXPIRED" : status === "EXPIRED" ? "EXPIRED" : "RELEASED",
        holdEndedAt: sold || status === "CANCELED" || status === "EXPIRED" || status === "REVIEW_REQUIRED" ? new Date(createdAt + (3 + k) * MIN).toISOString() : null,
        ticketId: sold ? nextId(0x7c) : null,
        ticketNumber: sold ? `T-DEMO-${String(orderSeq).padStart(4, "0")}-${k + 1}` : null,
        ticketStatus: sold ? "ISSUED" : null,
      };
    });
    const logs: StatusLog[] = [{ id: nextId(0x10), fromStatus: null, toStatus: "PENDING", source: "API", createdAt: new Date(createdAt).toISOString() }];
    if (status !== "PENDING") {
      const mid = status === "PAID" || status === "PAYMENT_UNKNOWN" ? "PAYMENT_CONFIRMING" : null;
      if (mid) logs.push({ id: nextId(0x10), fromStatus: "PENDING", toStatus: mid, source: "RETURN", createdAt: new Date(createdAt + 3 * MIN).toISOString() });
      logs.push({
        id: nextId(0x10),
        fromStatus: mid ?? "PENDING",
        toStatus: status,
        source: status === "EXPIRED" ? "EXPIRY_JOB" : status === "PAYMENT_UNKNOWN" ? "PG_REQUERY" : status === "REVIEW_REQUIRED" ? "WEBHOOK" : "RETURN",
        createdAt: new Date(createdAt + (status === "EXPIRED" ? 7 : 4) * MIN).toISOString(),
      });
    }
    const order: DemoOrder = {
      id,
      orderNumber: `DEMO-${String(orderSeq).padStart(6, "0")}`,
      sessionId: session.id,
      status,
      totalAmount: total,
      currency: "KRW",
      createdAt: new Date(createdAt).toISOString(),
      holdExpiresAt: new Date(createdAt + 7 * MIN).toISOString(),
      paidAt: paid ? new Date(createdAt + 4 * MIN).toISOString() : null,
      customerName: maskName(p.name),
      customerPhone: maskPhone(p.phone),
      rawName: p.name,
      rawPhone: p.phone,
      items,
      logs,
      moves: [],
    };
    orders.push(order);
    const payStatus = opts.payment === undefined ? (paid ? "SUCCEEDED" : status === "CANCELED" ? "FAILED" : status === "PAYMENT_UNKNOWN" ? "UNKNOWN" : null) : opts.payment;
    if (payStatus) {
      const method = opts.method ?? (rnd() < 0.62 ? "CARD" : "EASY_PAY");
      const ok = payStatus === "SUCCEEDED";
      payments.push({
        id: nextId(0x9a),
        orderId: id,
        provider: "TOSS",
        status: payStatus,
        role: ok ? "PRIMARY" : null,
        methodType: method,
        requestedAmount: total,
        approvedAmount: ok ? total : null,
        refundedAmount: "0",
        currency: "KRW",
        cardCompany: method === "CARD" ? ["신한", "국민", "현대", "삼성", "BC", "하나"][Math.floor(rnd() * 6)] : null,
        easyPayProvider: method === "EASY_PAY" ? ["토스페이", "카카오페이", "네이버페이"][Math.floor(rnd() * 3)] : null,
        approvedAt: ok ? new Date(createdAt + 4 * MIN).toISOString() : null,
        createdAt: new Date(createdAt + 1 * MIN).toISOString(),
        lastVerifiedAt: new Date(createdAt + 4 * MIN).toISOString(),
        providerPaymentId: ok || payStatus === "UNKNOWN" ? `demo_pay_${String(orderSeq).padStart(6, "0")}` : null,
        logs: [
          { id: nextId(0x11), fromStatus: null, toStatus: "READY", source: "API", createdAt: new Date(createdAt + 1 * MIN).toISOString() },
          ...(payStatus === "READY" ? [] : [{ id: nextId(0x11), fromStatus: "READY", toStatus: payStatus, source: payStatus === "UNKNOWN" ? "PG_REQUERY" : "RETURN", createdAt: new Date(createdAt + 4 * MIN).toISOString() }]),
        ],
      });
    }
    return order;
  }

  /* 예비 사석 개방(S04)·기타 차단 */
  sessions.forEach((s, i) => {
    for (const key of PLAN[i].releaseReserve) {
      const seat = s.seats.find((x) => x.key === key)!;
      seat.status = "AVAILABLE";
      seat.reserve = false;
      seat.wasReserve = true;
      addAudit(superAdmin.id, "RESERVE_RELEASE", "SESSION_SEAT", seat.id, now - 2 * DAY + i * HOUR, { sessionId: s.id, seatLabels: [`${seat.row}열 ${seat.number}번`], before: "예비 사석", after: "판매 가능", reason: "예비 사석 개방 — 매진 임박 회차 추가 판매" });
    }
    for (const key of PLAN[i].extraBlock) {
      const seat = s.seats.find((x) => x.key === key)!;
      seat.status = "BLOCKED";
      addAudit(staff.id, "SEAT_BLOCK", "SESSION_SEAT", seat.id, now - 3 * DAY + i * HOUR, { sessionId: s.id, seatLabels: [`${seat.row}열 ${seat.number}번`], before: "판매 가능", after: "운영 차단", reason: "제작진 초청 좌석 확보" });
    }
  });

  /* 판매 완료: 열별 연속 묶음(1~4석)으로 주문을 만든다. 앞·가운데 열이 먼저 팔린다. */
  sessions.forEach((s, si) => {
    const groups: DemoSeat[][] = [];
    const byRow = new Map<string, DemoSeat[]>();
    for (const seat of s.seats) if (seat.status === "AVAILABLE") byRow.set(seat.row, [...(byRow.get(seat.row) ?? []), seat]);
    const rowOrder = [...byRow.keys()];
    rowOrder.forEach((row, ri) => {
      const list = byRow.get(row)!;
      let k = 0;
      while (k < list.length) {
        const size = Math.min(list.length - k, 1 + Math.floor(rnd() * 4));
        groups.push(list.slice(k, k + size));
        k += size;
      }
      void ri;
    });
    const scored = groups.map((g) => ({ g, score: rowOrder.indexOf(g[0].row) + rnd() * 6 })).sort((a, b) => a.score - b.score);
    let remaining = PLAN[si].sold;
    for (const { g } of scored) {
      if (remaining <= 0) break;
      const take = g.slice(0, Math.min(g.length, remaining));
      remaining -= take.length;
      for (const seat of take) seat.status = "SOLD";
      const at = salesStart + Math.floor(rnd() * (8.5 * DAY));
      makeOrder(s, take, "PAID", at);
    }
  });

  /* 임시 점유 · 결제 결과 미확인 */
  const free = (s: DemoSession, n: number) => s.seats.filter((x) => x.status === "AVAILABLE" && !x.hold).slice(-n);
  function hold(s: DemoSession, n: number, status: "PENDING" | "PAYMENT_UNKNOWN" | "PAYMENT_CONFIRMING", ageMin: number, payment?: PaymentRow["status"]) {
    const seats = free(s, n);
    const at = now - ageMin * MIN;
    const o = makeOrder(s, seats, status, at, payment ? { payment } : {});
    for (const seat of seats) seat.hold = { status: status === "PENDING" ? "ACTIVE" : "CONFIRMING", expiresAt: status === "PENDING" ? at + 7 * MIN : at + 7 * MIN, orderId: o.id };
    return o;
  }
  hold(sessions[0], 2, "PENDING", 2);
  hold(sessions[1], 3, "PENDING", 4);
  const unknownOrder = hold(sessions[1], 2, "PAYMENT_UNKNOWN", 38);
  hold(sessions[4], 4, "PENDING", 1);
  // 결제 실패 후 재시도 대기(주문은 PENDING 유지, 점유 남음) · 결제 확인 중(정상 진행)
  hold(sessions[5], 2, "PENDING", 3, "FAILED");
  hold(sessions[3], 1, "PAYMENT_CONFIRMING", 1, "CONFIRMING");
  // 승인 금액 불일치 — 자동 확정 불가(REVIEW_REQUIRED, 좌석 보호 중)
  const mismatchOrder = hold(sessions[5], 2, "PAYMENT_UNKNOWN", 70);
  mismatchOrder.status = "REVIEW_REQUIRED";
  mismatchOrder.logs.push({ id: nextId(0x10), fromStatus: "PAYMENT_UNKNOWN", toStatus: "REVIEW_REQUIRED", source: "PG_REQUERY", createdAt: new Date(now - 68 * MIN).toISOString() });

  /* 결제 실패·만료 주문(좌석은 다시 판매 가능) */
  for (let i = 0; i < 14; i++) {
    const s = sessions[i % 6];
    const seats = s.seats.filter((x) => x.status === "SOLD").slice(i, i + 1 + (i % 3));
    makeOrder(s, seats, i % 3 === 0 ? "EXPIRED" : "CANCELED", salesStart + Math.floor(rnd() * 8 * DAY), { payment: i % 3 === 0 ? null : "FAILED" });
  }

  /* 발권 불가 승인(점유 만료 뒤 결제 승인) — 확인 필요 */
  const lateSeats = sessions[2].seats.filter((x) => x.status === "SOLD").slice(5, 7);
  const lateOrder = makeOrder(sessions[2], lateSeats, "REVIEW_REQUIRED", now - 5 * HOUR);

  const paidOrders = orders.filter((o) => o.status === "PAID");
  const pick = (sessionIdx: number, minSeats: number, skip = 0) => paidOrders.filter((o) => o.sessionId === sessions[sessionIdx].id && o.items.length >= minSeats)[skip];
  const payOf = (o: DemoOrder) => payments.find((p) => p.orderId === o.id && p.role === "PRIMARY")!;

  /* 초과 결제(중복 승인) */
  function addExcess(o: DemoOrder, at: number) {
    const p: DemoPayment = {
      ...payOf(o),
      id: nextId(0x9a),
      role: "EXCESS",
      createdAt: new Date(at).toISOString(),
      approvedAt: new Date(at).toISOString(),
      providerPaymentId: `demo_pay_x${o.orderNumber.slice(-4)}`,
      logs: [{ id: nextId(0x11), fromStatus: null, toStatus: "SUCCEEDED", source: "WEBHOOK", createdAt: new Date(at).toISOString() }],
    };
    payments.push(p);
    return p;
  }
  const excessOrder = pick(3, 2, 1);
  const excessPay = addExcess(excessOrder, now - 20 * HOUR);
  const excessDoneOrder = pick(0, 1, 4);
  const excessDonePay = addExcess(excessDoneOrder, now - 4 * DAY);

  /* 환불 시나리오(Phase 1 수동 환불) */
  const refunds: DemoRefund[] = [];
  function refund(o: DemoOrder, n: number | "all", state: Partial<DemoRefund> & { status: RefundRow["status"] }, at: number, by = staff.id): DemoRefund {
    const items = n === "all" ? o.items : o.items.slice(0, n);
    const r: DemoRefund = {
      id: nextId(0x4f),
      orderId: o.id,
      paymentId: payOf(o).id,
      refundType: "SEAT",
      totalAmount: String(items.length * DEMO_PRICE),
      provider: "TOSS",
      verifiedAt: null,
      completedAt: null,
      createdAt: new Date(at).toISOString(),
      itemIds: items.map((i) => i.id),
      intake: false,
      approved: false,
      pgExecuted: false,
      providerRefundId: null,
      candidates: [],
      evidenceMatched: false,
      ...state,
    };
    refunds.push(r);
    const ra = { orderId: o.id, sessionId: o.sessionId, seatLabels: items.map((i) => i.seatLabel ?? ""), reason: state.reason ?? "고객 요청(카카오톡 채널)" };
    addAudit(by, "REFUND_REQUEST", "REFUND", r.id, at, ra);
    if (r.intake) addAudit(by, "SEAT_REFUND_INTAKE", "REFUND", r.id, at + 20 * MIN, ra);
    if (r.approved) addAudit(superAdmin.id, "REFUND_APPROVE", "REFUND", r.id, at + 2 * HOUR, ra);
    if (r.pgExecuted) addAudit(superAdmin.id, "REFUND_PG_EXECUTED", "REFUND", r.id, at + 3 * HOUR, ra);
    if (r.status === "WITHDRAWN") addAudit(by, "REFUND_WITHDRAW", "REFUND", r.id, at + HOUR, { ...ra, reason: "고객이 환불 요청 취소" });
    return r;
  }
  refund(pick(1, 2), "all", { status: "REQUESTED" }, now - 50 * MIN); // 접수 기록 필요
  refund(pick(2, 3), 1, { status: "REQUESTED", intake: true }, now - 6 * HOUR); // 부분 환불 · 승인 대기
  refund(pick(4, 2), "all", { status: "REQUESTED", intake: true, approved: true }, now - 26 * HOUR); // PG 취소 실행 대기
  const rd = refund(pick(0, 2), 1, { status: "VERIFYING", intake: true, approved: true, pgExecuted: true }, now - 30 * HOUR); // 검증 — 후보 선택 필요
  rd.candidates = ["demo_cancel_7f3a91", "demo_cancel_7f3a92"];
  refund(pick(5, 2), "all", { status: "VERIFYING", intake: true, approved: true, pgExecuted: true, providerRefundId: "demo_cancel_51c0e2" }, now - 2 * DAY); // 검증 — 정산 대기
  refund(pick(3, 1, 3), "all", { status: "WITHDRAWN", intake: true }, now - 3 * DAY, staff2.id);

  /* 완료된 좌석 환불(부분 취소·전체 취소) — 티켓 무효, 좌석은 판매 가능으로 반환 */
  function settleSeats(r: DemoRefund, at: number) {
    const o = orders.find((x) => x.id === r.orderId)!;
    const sess = sessions.find((x) => x.id === o.sessionId)!;
    for (const it of o.items)
      if (r.itemIds.includes(it.id)) {
        it.ticketStatus = "VOID";
        const seat = sess.seats.find((x) => x.id === it.sessionSeatId)!;
        seat.status = "AVAILABLE";
      }
    r.status = "COMPLETED";
    r.verifiedAt = r.completedAt = new Date(at).toISOString();
    const p = payOf(o);
    p.refundedAmount = String(BigInt(p.refundedAmount) + BigInt(r.totalAmount));
    addAudit(staff.id, "REFUND_COMPLETE", "REFUND", r.id, at, { orderId: o.id, sessionId: o.sessionId, seatLabels: o.items.filter((i) => r.itemIds.includes(i.id)).map((i) => i.seatLabel ?? ""), reason: r.reason ?? null, before: "환불 처리 중", after: "환불 완료" });
  }
  settleSeats(refund(pick(4, 3, 2), 1, { status: "REQUESTED", reason: "일행 1명 불참" }, now - 5 * DAY), now - 5 * DAY + 2 * HOUR); // 부분 취소
  settleSeats(refund(pick(5, 2, 2), "all", { status: "REQUESTED", reason: "개인 일정 변경" }, now - 4 * DAY), now - 4 * DAY + 3 * HOUR); // 전체 취소
  const failed = refund(pick(4, 2, 4), "all", { status: "FAILED", reason: "고객 요청(이메일)" }, now - 28 * HOUR);
  failed.failure = "결제사 취소 응답 시간 초과 — 결제사가 거절로 확정, 같은 건을 다시 환불해야 합니다(데모 시나리오).";
  addAudit(staff.id, "REFUND_COMPLETE", "REFUND", failed.id, now - 27 * HOUR, { orderId: failed.orderId, reason: "고객 요청(이메일)", before: "환불 처리 중", after: "환불 실패", result: "FAILED" });

  /* 관리자 좌석 이동 이력(같은 회차·같은 가격) */
  {
    const o = pick(2, 2, 1);
    const sess = sessions[2];
    const it = o.items[0];
    const from = sess.seats.find((x) => x.id === it.sessionSeatId)!;
    const to = sess.seats.find((x) => x.status === "AVAILABLE" && !x.reserve && !x.hold)!;
    from.status = "AVAILABLE";
    to.status = "SOLD";
    const fromLabel = it.seatLabel!;
    Object.assign(it, { sessionSeatId: to.id, svgSeatId: to.key, seatLabel: `${to.row}열 ${to.number}번`, ticketNumber: `${it.ticketNumber}-R1` });
    const at = now - 2 * DAY - 3 * HOUR;
    o.moves.push({ id: nextId(0x3e), orderItemId: it.id, fromLabel, toLabel: it.seatLabel!, reason: "휠체어 동반 고객 — 통로 쪽 좌석 요청", adminId: staff.id, at: new Date(at).toISOString() });
    addAudit(staff.id, "SEAT_MOVE", "ORDER_ITEM", it.id, at, { orderId: o.id, sessionId: sess.id, seatLabels: [fromLabel, it.seatLabel!], before: fromLabel, after: it.seatLabel!, reason: "휠체어 동반 고객 — 통로 쪽 좌석 요청" });
  }

  // 초과 결제 반환 완료
  const excessRefund: DemoRefund = {
    id: nextId(0x4f),
    orderId: excessDoneOrder.id,
    paymentId: excessDonePay.id,
    refundType: "PAYMENT_EXCESS",
    totalAmount: excessDonePay.approvedAmount!,
    status: "COMPLETED",
    provider: "TOSS",
    verifiedAt: new Date(now - 3 * DAY).toISOString(),
    completedAt: new Date(now - 3 * DAY).toISOString(),
    createdAt: new Date(now - 4 * DAY + HOUR).toISOString(),
    itemIds: [],
    intake: true,
    approved: true,
    pgExecuted: true,
    providerRefundId: "demo_cancel_0be114",
    candidates: [],
    evidenceMatched: true,
  };
  refunds.push(excessRefund);
  excessDonePay.refundedAmount = excessDonePay.approvedAmount!;
  addAudit(superAdmin.id, "REFUND_REQUEST", "REFUND", excessRefund.id, now - 4 * DAY + HOUR);
  addAudit(superAdmin.id, "REFUND_APPROVE", "REFUND", excessRefund.id, now - 4 * DAY + 2 * HOUR);
  addAudit(superAdmin.id, "REFUND_PG_EXECUTED", "REFUND", excessRefund.id, now - 3 * DAY - HOUR);

  /* 확인 필요 사안 */
  const unknownPay = payments.find((p) => p.orderId === unknownOrder.id)!;
  const latePay = payments.find((p) => p.orderId === lateOrder.id)!;
  const mismatchPay = payments.find((p) => p.orderId === mismatchOrder.id)!;
  Object.assign(mismatchPay, { status: "SUCCEEDED", role: null, approvedAmount: String(Number(mismatchPay.requestedAmount) - 10_000), approvedAt: new Date(now - 68 * MIN).toISOString() });
  const cs = (o: Partial<ReviewCaseRow> & Pick<ReviewCaseRow, "caseType" | "severity" | "status">, at: number): ReviewCaseRow => ({
    id: nextId(0xca),
    orderId: null,
    paymentId: null,
    refundId: null,
    assignedAdminId: null,
    resolutionAction: null,
    resolvedAt: null,
    createdAt: new Date(at).toISOString(),
    ...o,
  });
  const cases: ReviewCaseRow[] = [
    cs({ caseType: "UNFULFILLABLE_APPROVAL", severity: "CRITICAL", status: "OPEN", orderId: lateOrder.id, paymentId: latePay.id }, now - 5 * HOUR + 6 * MIN),
    cs({ caseType: "AMOUNT_MISMATCH", severity: "CRITICAL", status: "OPEN", orderId: mismatchOrder.id, paymentId: mismatchPay.id }, now - 68 * MIN),
    cs({ caseType: "PAYMENT_UNKNOWN_PROLONGED", severity: "WARN", status: "OPEN", orderId: unknownOrder.id, paymentId: unknownPay.id }, now - 30 * MIN),
    cs({ caseType: "EXCESS_PAYMENT", severity: "WARN", status: "IN_PROGRESS", orderId: excessOrder.id, paymentId: excessPay.id, assignedAdminId: staff.id }, now - 20 * HOUR + 2 * MIN),
    cs({ caseType: "REFUND_VERIFICATION_PENDING", severity: "WARN", status: "OPEN", orderId: rd.orderId, paymentId: rd.paymentId, refundId: rd.id }, now - 6 * HOUR),
    cs({ caseType: "OUTBOX_DEAD", severity: "INFO", status: "OPEN" }, now - 9 * HOUR),
    cs({ caseType: "EXCESS_PAYMENT", severity: "WARN", status: "RESOLVED", orderId: excessDoneOrder.id, paymentId: excessDonePay.id, assignedAdminId: superAdmin.id, resolutionAction: "CREATE_EXCESS_REFUND_REQUEST", resolvedAt: new Date(now - 3 * DAY).toISOString() }, now - 4 * DAY),
    cs({ caseType: "WEBHOOK_UNMATCHED", severity: "INFO", status: "RESOLVED", assignedAdminId: staff2.id, resolutionAction: "ACKNOWLEDGE", resolvedAt: new Date(now - 5 * DAY).toISOString() }, now - 6 * DAY),
  ];

  /* Sheets 전송 실패(DEAD) */
  const outbox: DemoStore["outbox"] = [
    { id: nextId(0x0b), orderId: paidOrders[3].id, eventType: "ORDER_PAID", version: "3", attemptCount: 8, failureCode: "MIRROR_WRITE_FAILED", updatedAt: new Date(now - 9 * HOUR).toISOString(), status: "DEAD" },
    { id: nextId(0x0b), orderId: paidOrders[11].id, eventType: "ORDER_PAID", version: "3", attemptCount: 8, failureCode: "LEASE_ATTEMPTS_EXHAUSTED", updatedAt: new Date(now - 8 * HOUR).toISOString(), status: "DEAD" },
    { id: nextId(0x0b), orderId: rd.orderId, eventType: "REFUND_REQUESTED", version: "1", attemptCount: 1, failureCode: "INVALID_OUTBOX_EVENT", updatedAt: new Date(now - 30 * HOUR).toISOString(), status: "DEAD" },
  ];

  /* 감사 로그 보충 */
  addAudit(superAdmin.id, "ADMIN_LOGIN", "ADMIN", superAdmin.id, now - 40 * MIN);
  addAudit(staff.id, "ADMIN_LOGIN", "ADMIN", staff.id, now - 3 * HOUR);
  addAudit(staff2.id, "ADMIN_LOGIN", "ADMIN", staff2.id, now - 26 * HOUR);
  addAudit(superAdmin.id, "OUTBOX_RETRY", "OUTBOX_EVENT", nextId(0x0b), now - 2 * DAY, { reason: "Sheets 일시 오류 복구 후 재전송" });
  addAudit(staff.id, "ACKNOWLEDGE", "REVIEW_CASE", cases[6].id, now - 5 * DAY);
  audit.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const jobAt = (ago: number) => new Date(now - ago * MIN).toISOString();
  const monitoring: MonitoringData = {
    jobs: [
      { job: "expire-orders", startedAt: jobAt(1), finishedAt: jobAt(1), outcome: "SUCCESS" },
      { job: "recover-payments", startedAt: jobAt(4), finishedAt: jobAt(4), outcome: "SUCCESS" },
      { job: "deliver-outbox", startedAt: jobAt(2), finishedAt: jobAt(2), outcome: "FAILED" },
      { job: "check-consistency", startedAt: jobAt(55), finishedAt: jobAt(54), outcome: "SUCCESS" },
    ],
    alerts: [
      { id: nextId(0xa1), code: "OUTBOX_DEAD", severity: "WARN", createdAt: jobAt(9 * 60), deliveryState: "PENDING" },
      { id: nextId(0xa1), code: "PAYMENT_UNKNOWN_PROLONGED", severity: "WARN", createdAt: jobAt(30), deliveryState: "PENDING" },
      { id: nextId(0xa1), code: "UNFULFILLABLE_APPROVAL", severity: "CRITICAL", createdAt: jobAt(5 * 60 - 6), deliveryState: "PENDING" },
    ],
    reports: [{ id: nextId(0xa2), from: new Date(now - 2 * DAY).toISOString(), to: new Date(now - DAY).toISOString(), reportEntries: 58, matchedLedgerRows: 58, createdAt: new Date(now - 20 * HOUR).toISOString() }],
    deliveryStatus: "NOT_CONNECTED",
  };

  orders.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  payments.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  refunds.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  cases.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return { createdAt: now, sessions, orders, payments, refunds, cases, outbox, audit, monitoring, admins, seq: { order: orderSeq, id: idSeq } };
}
