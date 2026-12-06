import { describe, expect, it, vi } from "vitest";
import { autoHold } from "@/components/booking/auto-hold";

const S = "11111111-1111-4111-8111-111111111111";
const A = "22222222-2222-4222-8222-222222222222";
const B = "33333333-3333-4333-8333-333333333333";
const O = "44444444-4444-4444-8444-444444444444";
const K = "55555555-5555-4555-8555-555555555555";
const wish = [
  { id: A, label: "A1", price: 50000 },
  { id: B, label: "A2", price: 50000 },
];
const seats = (over: Record<string, { status?: string; price?: number }> = {}, sellable = true) =>
  ({ ok: true, status: 200, json: async () => ({ session: { sellable }, seats: [A, B].map((id) => ({ id, status: "AVAILABLE", price: 50000, ...over[id] })) }) }) as unknown as Response;

function deps(res: Response | Error, order: Awaited<ReturnType<NonNullable<Parameters<typeof autoHold>[3]>["createOrder"]>> = { ok: true, holdId: O }) {
  return {
    fetch: vi.fn(async () => {
      if (res instanceof Error) throw res;
      return res;
    }) as unknown as typeof fetch,
    createOrder: vi.fn(async () => order),
  };
}

describe("autoHold (B안 자동 좌석 확보)", () => {
  it("변동 없음 → 같은 키로 주문 생성", async () => {
    const d = deps(seats());
    expect(await autoHold(S, wish, K, d)).toEqual({ kind: "held", orderId: O });
    expect(d.createOrder).toHaveBeenCalledWith(S, [A, B], K);
  });

  it("가격 확인 API 네트워크 오류 → 주문을 만들지 않는다", async () => {
    const d = deps(new Error("offline"));
    expect(await autoHold(S, wish, K, d)).toEqual({ kind: "failed", result: { ok: false, code: "NETWORK" } });
    expect(d.createOrder).not.toHaveBeenCalled();
  });

  it("가격 확인 API 5xx → 주문을 만들지 않는다", async () => {
    const d = deps({ ok: false, status: 503 } as Response);
    expect((await autoHold(S, wish, K, d)).kind).toBe("failed");
    expect(d.createOrder).not.toHaveBeenCalled();
  });

  it("가격 변경 → 좌석 화면 재확인, 주문 없음", async () => {
    const d = deps(seats({ [B]: { price: 60000 } }));
    expect(await autoHold(S, wish, K, d)).toEqual({ kind: "recheck", reason: "price" });
    expect(d.createOrder).not.toHaveBeenCalled();
  });

  it("판매 중단 → 회차 재확인, 주문 없음", async () => {
    const d = deps(seats({}, false));
    expect(await autoHold(S, wish, K, d)).toEqual({ kind: "recheck", reason: "session" });
    expect(d.createOrder).not.toHaveBeenCalled();
  });

  it("응답 유실 후 재시도: 내 확보 좌석이 판매 불가로 보여도 같은 키로 요청해 기존 주문을 돌려받는다", async () => {
    const d = deps(seats({ [A]: { status: "HELD" }, [B]: { status: "HELD" } }));
    expect(await autoHold(S, wish, K, d)).toEqual({ kind: "held", orderId: O });
    expect(d.createOrder).toHaveBeenCalledWith(S, [A, B], K);
  });

  it("다른 고객 좌석 → 서버가 원자적으로 거절 → 좌석 화면 재확인", async () => {
    const d = deps(seats({ [A]: { status: "HELD" } }), { ok: false, code: "SEAT_UNAVAILABLE", unavailableSeatIds: [A] });
    expect(await autoHold(S, wish, K, d)).toEqual({ kind: "recheck", reason: "seat" });
  });

  it("중복 복귀(동시 2회)도 같은 키만 쓴다", async () => {
    const d = deps(seats());
    await Promise.all([autoHold(S, wish, K, d), autoHold(S, wish, K, d)]);
    expect(new Set((d.createOrder as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[2]))).toEqual(new Set([K]));
  });
});
