import { describe, expect, it } from "vitest";
import type { AdminMe } from "@/components/admin/api/client";
import type { BookingStateKey } from "@/components/admin/api/ops";
import { createDemoApi } from "@/components/admin/demo/api";
import { createDemoStore, DEMO_ADMINS } from "@/components/admin/demo/data";
import { needsAction, quickTabOf, statesForTab, BOOKING_STATE_LABEL } from "@/components/admin/model/booking";
import { krw, paymentFactRows, paymentFacts } from "@/components/admin/orders/order-inline";
import { bookingSeatIds } from "@/components/admin/seats/seat-manager";

const NOW = Date.parse("2027-01-10T03:00:00.000Z");
function setup() {
  const store = createDemoStore(NOW);
  const a = DEMO_ADMINS.find((x) => x.role === "SUPER_ADMIN")!;
  const api = createDemoApi({ store, me: () => ({ id: a.id, name: a.name, role: a.role }) as AdminMe, latency: 0, now: () => NOW });
  return { store, ops: api.ops };
}
const ALL = Object.keys(BOOKING_STATE_LABEL) as BookingStateKey[];

describe("R42 빠른 탭 분류", () => {
  it("정상 결제 대기·자동 확인 중은 처리 필요가 아니다", () => {
    for (const s of ["PAYMENT_PENDING", "PAYMENT_FAILED", "PAYMENT_CONFIRMING", "PAYMENT_UNKNOWN", "REFUND_PROCESSING", "CONFIRMED", "EXPIRED"] as BookingStateKey[]) expect(needsAction(s, []), s).toBe(false);
  });
  it("환불 요청·실패, 발급 실패, 검토, 결과 지연, 중복 결제는 처리 필요(처리 필요가 우선)", () => {
    for (const s of ["REFUND_REQUESTED", "REFUND_FAILED", "APPROVED_NOT_ISSUED", "NEEDS_REVIEW"] as BookingStateKey[]) expect(quickTabOf(s, []), s).toBe("action");
    expect(quickTabOf("PAYMENT_UNKNOWN", ["PAYMENT_UNKNOWN_PROLONGED"])).toBe("action");
    expect(quickTabOf("CONFIRMED", ["EXCESS_PAYMENT"])).toBe("action");
    expect(quickTabOf("PARTIAL_CANCELED", [])).toBe("confirmed");
    expect(quickTabOf("CANCELED", [])).toBe("canceled");
    expect(quickTabOf("PAYMENT_PENDING", [])).toBeNull();
  });
  it("탭이 고를 수 있는 상세 상태는 그 탭에서 실제로 나올 수 있는 상태뿐", () => {
    for (const t of ["confirmed", "action", "canceled"] as const)
      for (const s of ALL) if (quickTabOf(s, []) === t) expect(statesForTab(t, ALL), `${t}:${s}`).toContain(s);
  });
  it("처리 필요 탭 건수 = 대시보드 예매 업무 대상의 합집합(중복 없이)", async () => {
    const { ops } = setup();
    const d = await ops.summary();
    const ids = new Set<string>();
    for (const t of d.tasks.filter((x) => x.href.startsWith("/admin/orders?"))) {
      const p = new URLSearchParams(t.href.split("?")[1]);
      const r = await ops.searchBookings({ state: (p.get("state") as BookingStateKey) ?? null, flag: (p.get("flag") as never) ?? null, limit: 1000 });
      r.items.forEach((x) => ids.add(x.id));
    }
    const tab = await ops.searchBookings({ tab: "action", limit: 1000 });
    expect(tab.total).toBe(ids.size);
    expect(new Set(tab.items.map((x) => x.id)).size).toBe(tab.items.length);
  });
  it("탭 합계 + 기타 = 전체", async () => {
    const { ops } = setup();
    const all = await ops.searchBookings({ limit: 1000 });
    const other = all.items.filter((r) => quickTabOf(r.state, r.flags) === null).length;
    let sum = other;
    for (const t of ["confirmed", "action", "canceled"] as const) sum += (await ops.searchBookings({ tab: t, limit: 1000 })).total;
    expect(sum).toBe(all.total);
  });
});

describe("R39 결제 정보 묶음", () => {
  it("₩ 형식·결제 전에는 결제 금액을 쓰지 않는다", () => {
    expect(krw("120000")).toBe("₩120,000");
    const pending = paymentFactRows(paymentFacts("120000", [{ status: "UNKNOWN", approvedAmount: null }], []));
    expect(pending.find((r) => r.label === "결제 금액")!.value).toBe("결제 확인 중");
    const none = paymentFactRows(paymentFacts("120000", [], []));
    expect(none.find((r) => r.label === "결제 금액")!.value).toBe("결제 전");
  });
  it("환불 완료·진행 중·실패를 구분한다", () => {
    const rows = paymentFactRows(paymentFacts("120000", [{ status: "SUCCEEDED", approvedAmount: "120000" }], [{ status: "COMPLETED", totalAmount: "40000" }, { status: "VERIFYING", totalAmount: "10000" }, { status: "FAILED", totalAmount: "5000" }]));
    expect(rows.map((r) => r.label)).toEqual(["주문 금액", "결제 금액", "환불 완료", "환불 진행 중", "환불 실패"]);
  });
});

describe("R41 예매 좌석 자동 선택", () => {
  const seats = new Set(["s1", "s2", "s3"]);
  it("유효 티켓 좌석만, 회차가 다르면 선택 안 함", () => {
    const o = { sessionId: "A", items: [{ sessionSeatId: "s1", ticketStatus: "ISSUED" }, { sessionSeatId: "s2", ticketStatus: "VOID" }, { sessionSeatId: "s9", ticketStatus: "ISSUED" }] };
    expect(bookingSeatIds(o, "A", seats)).toEqual(["s1"]);
    expect(bookingSeatIds(o, "B", seats)).toBeNull();
    expect(bookingSeatIds({ sessionId: "A", items: [{ sessionSeatId: "s1", ticketStatus: "VOID" }] }, "A", seats)).toEqual([]);
  });
});

describe("GPT 3: 환불 상태 확인 ≠ 환불 실행", () => {
  it("확인 중 환불은 실행 불가(409), 상태 확인은 요청 단계에 쓸 수 없음(409)", async () => {
    const { ops, store } = setup();
    const v = store.refunds.find((x) => x.status === "VERIFYING")!;
    await expect(ops.processRefund(v.id, "다시 실행")).rejects.toMatchObject({ status: 409 });
    const q = store.refunds.find((x) => x.status === "REQUESTED")!;
    await expect(ops.verifyRefund(q.id)).rejects.toMatchObject({ status: 409 });
    const out = await ops.verifyRefund(v.id);
    expect(out.status).toBe("COMPLETED");
  });
});

it("R41 includes live pending holds but excludes expired holds and void tickets",()=>{const o={sessionId:"A",status:"PENDING",holdExpiresAt:"2027-01-10T03:07:00.000Z",serverNow:"2027-01-10T03:00:00.000Z",items:[{sessionSeatId:"s1",ticketStatus:null,holdStatus:"ACTIVE"},{sessionSeatId:"s2",ticketStatus:"VOID",holdStatus:"ACTIVE"}]};expect(bookingSeatIds(o,"A",new Set(["s1","s2"]))).toEqual(["s1"]);expect(bookingSeatIds({...o,serverNow:o.holdExpiresAt},"A",new Set(["s1","s2"]))).toEqual([]);});
