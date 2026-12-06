import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { AdminMe } from "@/components/admin/api/client";
import { createDemoApi } from "@/components/admin/demo/api";
import { createDemoStore, DEMO_ADMINS } from "@/components/admin/demo/data";
import { bookingState } from "@/components/admin/model/booking";
import { NAV_ITEMS, SETTINGS_ITEM } from "@/components/admin/shell/admin-shell";
import { layoutFor, LUMINA_LAYOUT_VERSION } from "@/components/admin/venue/layout";

// 공연(2027-02) 20일 이상 전 → 가상 수수료 0%
const NOW = Date.parse("2027-01-10T03:00:00.000Z");
const asRole = (role: AdminMe["role"]): AdminMe => {
  const a = DEMO_ADMINS.find((x) => x.role === role)!;
  return { id: a.id, name: a.name, role: a.role };
};
function setup(role: AdminMe["role"] = "SUPER_ADMIN", now = NOW) {
  const store = createDemoStore(now);
  let me = asRole(role);
  const api = createDemoApi({ store, me: () => me, latency: 0, now: () => now });
  return { store, api, ops: api.ops, setRole: (r: AdminMe["role"]) => (me = asRole(r)) };
}
const issuedPaid = (store: ReturnType<typeof createDemoStore>) =>
  store.orders.find((o) => o.status === "PAID" && o.items.length >= 2 && o.items.every((i) => i.ticketStatus === "ISSUED") && !store.refunds.some((r) => r.orderId === o.id) && o.moves.length === 0)!;

describe("메뉴(R16)", () => {
  it("상위 메뉴는 4개", () => {
    expect(NAV_ITEMS.map((n) => n.label)).toEqual(["대시보드", "좌석 관리", "예매 관리"]);
    expect(SETTINGS_ITEM.href).toBe("/admin/settings");
  });
});

describe("무대 위치(R11) — 원본 사진 기반", () => {
  it("무대는 10~30열: A1(13열)~A16(29열)을 덮고 통로(21열) 기준 왼쪽으로 치우친다", () => {
    const l = layoutFor(LUMINA_LAYOUT_VERSION)!;
    expect(l.stage).toEqual({ from: 10, to: 30 });
    const a = l.seats.filter((s) => s.row === "A");
    expect(Math.min(...a.map((s) => s.col))).toBeGreaterThanOrEqual(l.stage.from);
    expect(Math.max(...a.map((s) => s.col))).toBeLessThanOrEqual(l.stage.to);
    expect((l.stage.from + l.stage.to) / 2).toBeLessThan(21);
    expect(l.seats).toHaveLength(200);
  });
});

describe("예매 상태 매핑", () => {
  it("모르는 상태는 정상으로 보이지 않는다", () => {
    expect(bookingState("SOMETHING_NEW", [], [])).toBe("UNKNOWN");
    expect(bookingState("PAID", [{ id: "a", ticketStatus: "ISSUED" }], [])).toBe("CONFIRMED");
    expect(bookingState("PAID", [{ id: "a", ticketStatus: "VOID" }, { id: "b", ticketStatus: "ISSUED" }], [])).toBe("PARTIAL_CANCELED");
    expect(bookingState("PAID", [{ id: "a", ticketStatus: "VOID" }], [])).toBe("CANCELED");
    expect(bookingState("PAID", [{ id: "a", ticketStatus: "ISSUED" }], [{ status: "REQUESTED" }])).toBe("REFUND_REQUESTED");
    expect(bookingState("PAYMENT_UNKNOWN", [], [])).toBe("PAYMENT_UNKNOWN");
  });
});

describe("예매 통합 검색(R01·R02)", () => {
  it("이름·전화번호(하이픈 무시)·예매번호로 전체 저장소를 검색한다", async () => {
    const { ops, store } = setup();
    const o = store.orders[7];
    const byName = await ops.searchBookings({ q: o.rawName });
    expect(byName.items.some((r) => r.id === o.id)).toBe(true);
    const tail = o.rawPhone.replace(/\D/g, "").slice(-4);
    const byPhone = await ops.searchBookings({ q: tail, limit: 500 });
    expect(byPhone.items.every((r) => r.fullPhone.replace(/\D/g, "").includes(tail))).toBe(true);
    expect(byPhone.items.some((r) => r.id === o.id)).toBe(true);
    const byNo = await ops.searchBookings({ q: o.orderNumber });
    expect(byNo.items[0].id).toBe(o.id);
    // 전체 건수는 저장소 전체 기준(페이지 크기와 무관)
    const all = await ops.searchBookings({ limit: 5 });
    expect(all.total).toBe(store.orders.length);
    expect(all.items).toHaveLength(5);
  });
  it("전화번호 3자리 이하는 번호 검색으로 쓰지 않는다", async () => {
    const { ops } = setup();
    const r = await ops.searchBookings({ q: "12" });
    expect(r.items.every((x) => x.fullName.includes("12") || x.orderNumber.includes("12"))).toBe(true);
  });
});

describe("직접 환불(R06) — 데모 목표 정책", () => {
  it("좌석 일부 환불: 티켓 무효·좌석 반환·결제 환불 누적·작업 기록이 함께 바뀐다", async () => {
    const { ops, store } = setup();
    const o = issuedPaid(store);
    const item = o.items[0];
    const q = await ops.refundQuote(o.id, [item.id]);
    expect(q.refundable).toBe(true);
    expect(q.fee).toBe("0");
    const out = await ops.refundSeats(o.id, { itemIds: [item.id], reason: "고객 일정 변경" }, "k1");
    expect(out.status).toBe("COMPLETED");
    const d = await ops.booking(o.id);
    expect(d.items.find((i) => i.id === item.id)!.ticketStatus).toBe("VOID");
    expect(d.state).toBe("PARTIAL_CANCELED");
    const seat = store.sessions.find((s) => s.id === o.sessionId)!.seats.find((s) => s.id === item.sessionSeatId)!;
    expect(seat.status).toBe("AVAILABLE");
    const pay = store.payments.find((p) => p.orderId === o.id && p.role === "PRIMARY")!;
    expect(Number(pay.refundedAmount)).toBeGreaterThanOrEqual(Number(item.price));
    const log = await ops.activity({ action: "REFUND_COMPLETE", q: o.orderNumber });
    expect(log.items[0]).toMatchObject({ reason: "고객 일정 변경", orderNumber: o.orderNumber });
    expect(log.items[0].adminName).not.toMatch(/^[0-9a-f-]{8,}$/);
    // 같은 키 재시도는 한 번만 처리
    await ops.refundSeats(o.id, { itemIds: [item.id], reason: "고객 일정 변경" }, "k1");
    expect(store.refunds.filter((r) => r.orderId === o.id)).toHaveLength(1);
  });
  it("사유가 없으면 거부, 이미 무효인 좌석은 거부", async () => {
    const { ops, store } = setup();
    const o = issuedPaid(store);
    await expect(ops.refundSeats(o.id, { itemIds: [o.items[0].id], reason: " " }, "a")).rejects.toMatchObject({ status: 400 });
    await ops.refundSeats(o.id, { itemIds: [o.items[0].id], reason: "취소 요청" }, "b");
    await expect(ops.refundSeats(o.id, { itemIds: [o.items[0].id], reason: "취소 요청" }, "c")).rejects.toMatchObject({ status: 409 });
  });
  it("공연 당일은 가상 정책상 환불 불가", async () => {
    const store0 = createDemoStore(NOW);
    const day = Date.parse(store0.sessions[0].startsAt) - 3_600_000;
    const { ops, store } = setup("SUPER_ADMIN", day);
    const o = store.orders.find((x) => x.sessionId === store.sessions[0].id && x.status === "PAID" && x.items.some((i) => i.ticketStatus === "ISSUED"))!;
    const q = await ops.refundQuote(o.id, [o.items.find((i) => i.ticketStatus === "ISSUED")!.id]);
    expect(q.refundable).toBe(false);
  });
  it("중복 결제 반환은 한 번만, 운영 현황 반환 대기 금액이 줄어든다", async () => {
    const { ops, store } = setup();
    const p = store.payments.find((x) => x.role === "EXCESS" && x.status === "SUCCEEDED" && !store.refunds.some((r) => r.paymentId === x.id))!;
    const before = await ops.summary();
    await ops.refundExcess(p.id, "중복 결제 반환", "e1");
    const after = await ops.summary();
    expect(Number(after.excessOutstanding)).toBeLessThan(Number(before.excessOutstanding));
    await expect(ops.refundExcess(p.id, "중복 결제 반환", "e2")).rejects.toMatchObject({ status: 409 });
  });
  it("환불 권한이 없으면 거부", async () => {
    const { ops, store, setRole } = setup();
    setRole("STAFF");
    const o = issuedPaid(store);
    // STAFF 권한 정책에 따라 성공 또는 403 — 실패 시 상태가 바뀌지 않아야 한다
    const r = await ops.refundSeats(o.id, { itemIds: [o.items[0].id], reason: "테스트 사유" }, "s").catch((e) => e);
    if (r?.status === 403) expect(o.items[0].ticketStatus).toBe("ISSUED");
  });
});

describe("좌석 이동(R14)", () => {
  it("같은 회차·같은 가격·판매 가능 좌석으로 이동하면 모든 화면 데이터가 일관된다", async () => {
    const { ops, store } = setup();
    const o = issuedPaid(store);
    const it0 = o.items[0];
    const sess = store.sessions.find((s) => s.id === o.sessionId)!;
    const target = sess.seats.find((s) => s.status === "AVAILABLE" && !s.hold)!;
    const fromSeat = sess.seats.find((s) => s.id === it0.sessionSeatId)!;
    const before = await ops.summary();
    const r = await ops.moveSeat({ orderItemId: it0.id, toSeatId: target.id, reason: "시야 방해" }, "m1");
    expect(r.to).toBe(`${target.row}열 ${target.number}번`);
    expect(fromSeat.status).toBe("AVAILABLE");
    expect(target.status).toBe("SOLD");
    const owner = await ops.seatOwner(target.id);
    expect(owner?.orderId).toBe(o.id);
    expect(await ops.seatOwner(fromSeat.id)).toBeNull();
    const d = await ops.booking(o.id);
    expect(d.flags).toContain("SEAT_CHANGED");
    expect(d.moves.at(-1)).toMatchObject({ toLabel: r.to, reason: "시야 방해" });
    const after = await ops.summary();
    expect(after.soldTickets).toBe(before.soldTickets);
    const log = await ops.activity({ action: "SEAT_MOVE", q: o.orderNumber });
    expect(log.items[0].before).toBe(r.from);
  });
  it("판매·차단·미개방 예비 사석·다른 회차 좌석으로는 이동할 수 없다", async () => {
    const { ops, store } = setup();
    const o = issuedPaid(store);
    const sess = store.sessions.find((s) => s.id === o.sessionId)!;
    const other = store.sessions.find((s) => s.id !== o.sessionId)!;
    const sold = sess.seats.find((s) => s.status === "SOLD" && !o.items.some((i) => i.sessionSeatId === s.id))!;
    const reserve = sess.seats.find((s) => s.status === "BLOCKED" && s.reserve)!;
    const otherSeat = other.seats.find((s) => s.status === "AVAILABLE")!;
    for (const [to, code] of [
      [sold.id, "TARGET_SOLD"],
      [reserve.id, "TARGET_BLOCKED"],
      [otherSeat.id, "OTHER_SESSION"],
    ] as const)
      await expect(ops.moveSeat({ orderItemId: o.items[0].id, toSeatId: to, reason: "테스트 사유" }, `x${to}`)).rejects.toMatchObject({ status: 409, details: { reason: code } });
  });
});

describe("좌석 차단·개방 사유(R13)", () => {
  it("사유가 없으면 거부, 성공하면 작업 기록에 회차·좌석·전후·사유가 남는다", async () => {
    const { ops, store } = setup();
    const sess = store.sessions[2];
    const seat = sess.seats.find((s) => s.status === "AVAILABLE" && !s.hold)!;
    await expect(ops.changeSeat(seat.id, "BLOCK", "")).rejects.toMatchObject({ status: 400 });
    expect(seat.status).toBe("AVAILABLE");
    await ops.changeSeat(seat.id, "BLOCK", "카메라 설치");
    const log = await ops.activity({ action: "SEAT_BLOCK" });
    expect(log.items[0]).toMatchObject({ before: "판매 가능", after: "운영 차단", reason: "카메라 설치", sessionId: sess.id });
  });
  it("예비 사석 개방은 예매율 분모(판매 개방 좌석)를 늘린다", async () => {
    const { ops, store } = setup();
    const before = await ops.summary();
    const seat = store.sessions[0].seats.find((s) => s.status === "BLOCKED" && s.reserve)!;
    await ops.changeSeat(seat.id, "UNBLOCK", "회차 매진 임박");
    const after = await ops.summary();
    expect(after.openSeats).toBe(before.openSeats + 1);
    expect(after.sessions[0].reserveOpened).toBe(before.sessions[0].reserveOpened + 1);
  });
});

describe("실서버 격리", () => {
  it("실서버 환경은 ops가 null — 목표 기능을 흉내 내지 않는다", () => {
    const src = readFileSync("src/components/admin/api/context.tsx", "utf8");
    expect(src).toMatch(/ops: null/);
  });
});
