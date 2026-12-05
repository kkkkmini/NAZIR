"use client";

import type { ApiSessionSeats } from "@/server/api-contract/catalog";
import type { HoldSeatsResult } from "@/server/seats/seat-types";
import { createOrder } from "@/components/seats/order-api";
import type { WishSeat } from "./wish-seats";

/**
 * B안(2026-12-05 확정): 본인인증 직후 희망 좌석을 자동으로 확보한다(기존 POST /orders 그대로).
 * 1. 공개 좌석 API로 희망 좌석의 현재 상태·가격을 확인한다. 하나라도 판매 불가·가격 변경이면 확보하지 않고 좌석 화면으로
 *    돌려보낸다(그곳에서 유효한 좌석만 다시 선택된 채로 안내).
 * 2. 모두 그대로면 희망 좌석 저장 때 만든 Idempotency-Key로 주문을 만든다. 같은 키라 새로고침·중복 복귀에도 주문은 1건.
 * 서버가 원자적으로 다시 검증한다(10석·진행 주문 1건·이중 판매·CSRF·요청 제한). 여기서의 확인은 안내용일 뿐이다.
 */
export type AutoHoldOutcome =
  | { kind: "held"; orderId: string }
  | { kind: "recheck"; reason: "seat" | "price" | "session" }
  | { kind: "failed"; result: Exclude<HoldSeatsResult, { ok: true }> };

export async function autoHold(sessionId: string, wish: readonly WishSeat[], key: string): Promise<AutoHoldOutcome> {
  try {
    const res = await fetch(`/api/v1/sessions/${encodeURIComponent(sessionId)}/seats`, { cache: "no-store", credentials: "same-origin" });
    if (res.status === 404) return { kind: "recheck", reason: "session" };
    if (res.ok) {
      const body = (await res.json()) as ApiSessionSeats;
      if (!body.session.sellable) return { kind: "recheck", reason: "session" };
      const now = new Map(body.seats.map((s) => [s.id, s]));
      if (wish.some((w) => now.get(w.id)?.status !== "AVAILABLE")) return { kind: "recheck", reason: "seat" };
      if (wish.some((w) => now.get(w.id)!.price !== w.price)) return { kind: "recheck", reason: "price" };
    }
    // 조회 실패(일시 오류)는 서버 주문 생성의 원자적 검증에 맡긴다.
  } catch {}
  const r = await createOrder(sessionId, wish.map((w) => w.id), key);
  if (r.ok) return { kind: "held", orderId: r.holdId };
  if (r.code === "SEAT_UNAVAILABLE") return { kind: "recheck", reason: "seat" };
  return { kind: "failed", result: r };
}
