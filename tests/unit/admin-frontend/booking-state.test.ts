import { describe, expect, it } from "vitest";
import type { AdminMe } from "@/components/admin/api/client";
import type { BookingStateKey } from "@/components/admin/api/ops";
import { createDemoApi } from "@/components/admin/demo/api";
import { createDemoStore, DEMO_ADMINS } from "@/components/admin/demo/data";
import { BACK_DEFAULT, listKey, safeBack, withFrom } from "@/components/admin/model/back";
import { BOOKING_STATE_TONE, bookingGuide, bookingState, SERVER_ORDER_STATUSES } from "@/components/admin/model/booking";

const NOW = Date.parse("2027-01-10T03:00:00.000Z");
function setup() {
  const store = createDemoStore(NOW);
  const a = DEMO_ADMINS.find((x) => x.role === "SUPER_ADMIN")!;
  const api = createDemoApi({ store, me: () => ({ id: a.id, name: a.name, role: a.role }) as AdminMe, latency: 0, now: () => NOW });
  return { store, ops: api.ops };
}
const issued = (id: string) => ({ id, ticketStatus: "ISSUED" });

describe("예매 상태 매핑(R33) — 서버 주문 상태 전수", () => {
  it("서버의 모든 주문 상태는 UNKNOWN이 아니다(PENDING 누락 회귀)", () => {
    for (const s of SERVER_ORDER_STATUSES) expect(bookingState(s, [], []), s).not.toBe("UNKNOWN");
    expect(bookingState("PENDING", [], [])).toBe("PAYMENT_PENDING");
  });
  it("서버에 없는 값(과거 별칭 포함)은 UNKNOWN", () => {
    for (const s of ["HOLD", "CREATED", "PENDING_PAYMENT", "FAILED", "PAYMENT_FAILED", "", "paid"]) expect(bookingState(s, [], []), s).toBe("UNKNOWN");
  });
  it("결제 실패는 주문 PENDING + 마지막 결제 시도 FAILED로 판정(재시도 가능)", () => {
    expect(bookingState("PENDING", [], [], { payments: [{ status: "FAILED" }] })).toBe("PAYMENT_FAILED");
    expect(bookingState("PENDING", [], [], { payments: [{ status: "FAILED" }, { status: "READY" }] })).toBe("PAYMENT_PENDING");
  });
  it("결제 확인 중·결과 미확정·검토·발권 불가를 서로 구분", () => {
    expect(bookingState("PAYMENT_CONFIRMING", [], [])).toBe("PAYMENT_CONFIRMING");
    expect(bookingState("PAYMENT_UNKNOWN", [], [])).toBe("PAYMENT_UNKNOWN");
    expect(bookingState("REVIEW_REQUIRED", [], [], { openCases: ["AMOUNT_MISMATCH"] })).toBe("NEEDS_REVIEW");
    expect(bookingState("REVIEW_REQUIRED", [], [], { openCases: ["UNFULFILLABLE_APPROVAL"] })).toBe("APPROVED_NOT_ISSUED");
    expect(bookingState("UNFULFILLED", [], [])).toBe("UNFULFILLED");
    expect(bookingState("EXPIRED", [], [])).toBe("EXPIRED");
    expect(bookingState("CANCELED", [], [])).toBe("ORDER_CANCELED");
    expect(bookingState("REFUNDED", [{ id: "a", ticketStatus: "VOID" }], [])).toBe("CANCELED");
  });
  it("환불: 실패 > 요청 > 결과 확인 중, 그 다음 부분/전체 취소", () => {
    const items = [issued("a"), issued("b")];
    expect(bookingState("PAID", items, [{ status: "VERIFYING" }, { status: "FAILED" }])).toBe("REFUND_FAILED");
    expect(bookingState("PAID", items, [{ status: "VERIFYING" }, { status: "REQUESTED" }])).toBe("REFUND_REQUESTED");
    expect(bookingState("PAID", items, [{ status: "VERIFYING" }])).toBe("REFUND_PROCESSING");
    expect(bookingState("PAID", items, [{ status: "WITHDRAWN" }, { status: "COMPLETED" }])).toBe("CONFIRMED");
  });
  it("정상 진행 상태는 빨강(개입 필요)으로 보이지 않는다", () => {
    const normal: BookingStateKey[] = ["CONFIRMED", "PAYMENT_PENDING", "PAYMENT_FAILED", "PAYMENT_CONFIRMING", "PAYMENT_UNKNOWN", "EXPIRED", "ORDER_CANCELED", "CANCELED", "UNFULFILLED", "REFUND_PROCESSING"];
    for (const k of normal) expect(BOOKING_STATE_TONE[k], k).not.toBe("red");
  });
});

describe("예외 안내(R34)", () => {
  it("정상 예매·정상 진행에는 안내를 만들지 않는다", () => {
    for (const state of ["CONFIRMED", "PAYMENT_PENDING", "PAYMENT_FAILED", "PAYMENT_CONFIRMING", "EXPIRED", "ORDER_CANCELED", "CANCELED", "PARTIAL_CANCELED"] as BookingStateKey[])
      expect(bookingGuide({ state, flags: [], openCases: [] }), state).toBeNull();
  });
  it("결제 결과 미확정: 재결제·환불 행동을 주지 않고, 지연 전에는 운영자 조치 없음", () => {
    const g = bookingGuide({ state: "PAYMENT_UNKNOWN", flags: [], openCases: [] })!;
    expect(g.operator).toBe(false);
    expect(g.actions).toEqual([]);
    expect(g.next).toMatch(/재결제나 환불을 안내하지/);
    const long = bookingGuide({ state: "PAYMENT_UNKNOWN", flags: ["PAYMENT_UNKNOWN_PROLONGED"], openCases: [] })!;
    expect(long.operator).toBe(true);
    expect(long.actions.some((a) => a.startsWith("REFUND") || a === "EXCESS_RETURN")).toBe(false);
  });
  it("환불 결과 확인 중에는 재실행이 아니라 결과 확인만 제시", () => {
    const g = bookingGuide({ state: "REFUND_PROCESSING", flags: [], openCases: [] })!;
    expect(g.actions).toEqual(["REFUND_VERIFY"]);
    expect(g.next).toMatch(/다시 실행하지 마세요/);
  });
  it("같은 '검토 필요'라도 원인을 구체적으로 설명", () => {
    expect(bookingGuide({ state: "NEEDS_REVIEW", flags: [], openCases: ["AMOUNT_MISMATCH"] })!.what).toMatch(/실제 결제 금액이 주문 금액과 다릅니다/);
    expect(bookingGuide({ state: "NEEDS_REVIEW", flags: [], openCases: ["DISALLOWED_METHOD"] })!.what).toMatch(/허용하지 않은 결제 수단/);
    expect(bookingGuide({ state: "APPROVED_NOT_ISSUED", flags: [], openCases: ["UNFULFILLABLE_APPROVAL"] })!.what).toMatch(/점유 시간이 끝난 뒤/);
  });
});

describe("돌아가기 경로(R32)", () => {
  it("콘솔 내부 목록·대시보드·좌석 관리만 허용, 나머지는 예매 목록", () => {
    expect(safeBack("/admin/orders?q=%EA%B9%80&state=CONFIRMED&offset=30")).toMatchObject({ label: "예매 목록" });
    expect(safeBack("/admin")).toMatchObject({ label: "대시보드" });
    expect(safeBack("/admin/seats?session=abc")).toMatchObject({ label: "좌석 관리" });
    for (const bad of [null, "", "https://evil.example/admin", "//evil.example", "/admin/orders//x", "javascript:alert(1)", "/admin\\..", "/admin/settings", "/admin/orders#x", "/x"]) expect(safeBack(bad)).toEqual(BACK_DEFAULT);
  });
  it("from을 붙이고, 스크롤 키에는 검색어 원문이 들어가지 않는다", () => {
    expect(withFrom("/admin/orders/1", "/admin/orders?q=홍")).toBe("/admin/orders/1?from=%2Fadmin%2Forders%3Fq%3D%ED%99%8D");
    expect(listKey("?q=홍길동")).not.toMatch(/홍/);
  });
});

describe("데모 운영 데이터 정합(R33·R34·R35)", () => {
  it("모든 데모 예매는 알려진 상태이고, 대표 상태가 하나 이상 존재", async () => {
    const { ops } = setup();
    const all = await ops.searchBookings({ limit: 1000 });
    const states = new Set(all.items.map((r) => r.state));
    expect(states.has("UNKNOWN")).toBe(false);
    for (const k of ["CONFIRMED", "PAYMENT_PENDING", "PAYMENT_FAILED", "PAYMENT_CONFIRMING", "PAYMENT_UNKNOWN", "NEEDS_REVIEW", "APPROVED_NOT_ISSUED", "EXPIRED", "ORDER_CANCELED", "REFUND_REQUESTED", "REFUND_PROCESSING", "PARTIAL_CANCELED", "CANCELED"] as BookingStateKey[])
      expect(states.has(k), k).toBe(true);
  });
  it("대시보드 처리 필요 건수 = 눌러 이동한 목록의 건수", async () => {
    const { ops } = setup();
    const d = await ops.summary();
    for (const t of d.tasks.filter((x) => x.href.startsWith("/admin/orders?"))) {
      const p = new URLSearchParams(t.href.split("?")[1]);
      const r = await ops.searchBookings({ state: (p.get("state") as BookingStateKey) ?? null, flag: (p.get("flag") as never) ?? null, limit: 1000 });
      expect(r.total, t.key).toBe(t.count);
    }
  });
  it("실패한 환불 건이 있는 좌석에는 새 환불을 만들 수 없다(이중 환불 방지)", async () => {
    const { ops, store } = setup();
    const r = store.refunds.find((x) => x.status === "FAILED")!;
    const o = store.orders.find((x) => x.id === r.orderId)!;
    await expect(ops.refundSeats(o.id, { itemIds: [r.itemIds[0]], reason: "중복 시도" }, "dup")).rejects.toMatchObject({ status: 409 });
  });
  it("경로 B: 등록된 환불 요청 처리 → 티켓·좌석·판매량·판매액·업무·작업 기록이 함께 갱신", async () => {
    const { ops, store } = setup();
    const before = await ops.summary();
    const r = store.refunds.find((x) => x.status === "REQUESTED" && x.refundType === "SEAT")!;
    const o = store.orders.find((x) => x.id === r.orderId)!;
    const out = await ops.processRefund(r.id, "고객 요청 확인");
    expect(out.status).toBe("COMPLETED");
    const d = await ops.booking(o.id);
    for (const id of r.itemIds) expect(d.items.find((i) => i.id === id)!.ticketStatus).toBe("VOID");
    expect(d.refunds.find((x) => x.id === r.id)!.status).toBe("COMPLETED");
    const seats = store.sessions.find((s) => s.id === o.sessionId)!.seats;
    for (const id of r.itemIds) expect(seats.find((s) => s.id === o.items.find((i) => i.id === id)!.sessionSeatId)!.status).toBe("AVAILABLE");
    const after = await ops.summary();
    expect(after.soldTickets).toBe(before.soldTickets - r.itemIds.length);
    expect(BigInt(after.ticketSales)).toBeLessThan(BigInt(before.ticketSales));
    expect(after.tasks.find((t) => t.key === "REFUND_REQUESTED")!.count).toBe(before.tasks.find((t) => t.key === "REFUND_REQUESTED")!.count - 1);
    expect((await ops.activity({ action: "REFUND_COMPLETE", q: o.orderNumber })).items.length).toBeGreaterThan(0);
    // 같은 요청을 다시 처리해도 이중 환불되지 않는다
    const again = await ops.processRefund(r.id, "다시");
    expect(again.message).toMatch(/이미 완료/);
    expect((await ops.summary()).soldTickets).toBe(after.soldTickets);
  });
});

describe("초과 결제 반환 실패 후 이중 반환 방지(GPT 지적)", () => {
  it("같은 결제에 FAILED 반환 건이 있으면 새 반환은 409, 남은 금액이 있어도 마찬가지", async () => {
    const { ops, store } = setup();
    const p = store.payments.find((x) => x.role === "EXCESS" && x.status === "SUCCEEDED")!;
    store.refunds.unshift({ ...store.refunds[0], id: "failed-excess", orderId: p.orderId, paymentId: p.id, refundType: "PAYMENT_EXCESS", status: "FAILED", totalAmount: "1000", itemIds: [] });
    await expect(ops.refundExcess(p.id, "다시 반환", "k-dup")).rejects.toMatchObject({ status: 409 });
  });
});
