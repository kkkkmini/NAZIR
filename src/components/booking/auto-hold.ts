"use client";

import type { ApiSessionSeats } from "@/server/api-contract/catalog";
import type { HoldSeatsResult } from "@/server/seats/seat-types";
import { createOrder } from "@/components/seats/order-api";
import type { WishSeat } from "./wish-seats";

/**
 * B안(2026-12-05 확정): 본인인증 직후 희망 좌석을 자동으로 확보한다(기존 POST /orders 그대로).
 * 1. 공개 좌석 API로 희망 좌석의 현재 상태·가격을 확인한다.
 *    - 확인 자체가 실패하면 주문을 만들지 않는다(고객이 본 가격을 확인하지 못한 채 진행하지 않음). 다시 시도를 안내한다.
 *    - 회차 판매 불가·가격 변경이면 확보하지 않고 좌석 화면으로 돌려보낸다.
 *    - 좌석이 "판매 불가"로 보이면 같은 Idempotency-Key로 한 번 더 요청한다. 앞선 시도가 성공했는데 응답만 잃어버린 경우
 *      그 좌석은 "내가 확보한 좌석"이라 판매 불가로 보이기 때문이다. 서버는 같은 키를 정확히 재생(replay)해 같은 주문을
 *      돌려주고, 정말 다른 고객의 좌석이면 원자적으로 거절(SEAT_UNAVAILABLE, 아무 좌석도 확보 안 됨)한다.
 * 2. 모두 그대로면 희망 좌석 저장 때 만든 Idempotency-Key로 주문을 만든다. 같은 키라 새로고침·중복 복귀에도 주문은 1건.
 * 서버가 원자적으로 다시 검증한다(10석·진행 주문 1건·이중 판매·CSRF·요청 제한). 가격은 서버(DB) 가격으로 주문되며,
 * 확인과 생성 사이의 가격 변경은 주문 확인 화면의 금액으로 고객이 결제 전에 확인한다(서버 기대 금액 검증은 F 과제).
 */
export type AutoHoldOutcome =
  | { kind: "held"; orderId: string }
  | { kind: "recheck"; reason: "seat" | "price" | "session" }
  | { kind: "failed"; result: Exclude<HoldSeatsResult, { ok: true }> };

type Deps = { fetch: typeof fetch; createOrder: typeof createOrder };

export async function autoHold(
  sessionId: string,
  wish: readonly WishSeat[],
  key: string,
  deps: Deps = { fetch: (...a) => fetch(...a), createOrder },
): Promise<AutoHoldOutcome> {
  try {
    const res = await deps.fetch(`/api/v1/sessions/${encodeURIComponent(sessionId)}/seats`, { cache: "no-store", credentials: "same-origin" });
    if (res.status === 404) return { kind: "recheck", reason: "session" };
    if (!res.ok) return { kind: "failed", result: { ok: false, code: "BUSY" } };
    const body = (await res.json()) as ApiSessionSeats;
    if (!body?.session?.sellable || !Array.isArray(body.seats)) return { kind: "recheck", reason: "session" };
    const now = new Map(body.seats.map((s) => [s.id, s]));
    if (wish.some((w) => !now.has(w.id))) return { kind: "recheck", reason: "seat" };
    if (wish.some((w) => now.get(w.id)!.price !== w.price)) return { kind: "recheck", reason: "price" };
    // 판매 불가로 보이는 좌석은 여기서 판단하지 않는다: 응답을 잃은 내 확보일 수 있으므로 같은 키로 서버에 맡긴다.
  } catch {
    return { kind: "failed", result: { ok: false, code: "NETWORK" } };
  }
  const r = await deps.createOrder(sessionId, wish.map((w) => w.id), key);
  if (r.ok) return { kind: "held", orderId: r.holdId };
  if (r.code === "SEAT_UNAVAILABLE") return { kind: "recheck", reason: "seat" };
  return { kind: "failed", result: r };
}
