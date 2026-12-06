"use client";

import { apiPost, IdentityApiError } from "@/components/identity/identity-api";
import type { HoldSeatsResult } from "@/server/seats/seat-types";

/** POST /api/v1/orders 성공 본문(API_SPEC §4.4). 화면은 orderId만 쓰고, 나머지는 A3-4가 서버에서 다시 읽는다. */
type OrderCreated = { orderId: string; status: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && UUID.test(x)) : []);

/**
 * 좌석 확보 + 주문 생성(원자적, 서버 판단). Idempotency-Key는 호출자가 "같은 선택의 같은 시도"마다 고정해 넘긴다:
 * 응답을 잃어버려 다시 눌러도 서버가 같은 주문을 돌려준다(중복 주문 방지). 선택이 바뀌면 새 키를 쓴다.
 * 성공은 201 응답의 orderId로만 정한다. 실패 시 어떤 좌석도 확보되지 않는다(서버 원자성).
 */
export async function createOrder(sessionId: string, sessionSeatIds: string[], idempotencyKey: string): Promise<HoldSeatsResult> {
  try {
    const r = await apiPost<OrderCreated>("/orders", { sessionId, sessionSeatIds }, { "Idempotency-Key": idempotencyKey });
    if (!r || typeof r.orderId !== "string" || !UUID.test(r.orderId)) return { ok: false, code: "INVALID_REQUEST" };
    return { ok: true, holdId: r.orderId };
  } catch (e) {
    if (!(e instanceof IdentityApiError)) return { ok: false, code: "NETWORK" };
    switch (e.code) {
      case "SEAT_UNAVAILABLE":
        return { ok: false, code: "SEAT_UNAVAILABLE", unavailableSeatIds: uuidList(e.details.unavailableSeatIds) };
      case "PURCHASE_LIMIT_EXCEEDED":
        return { ok: false, code: "PURCHASE_LIMIT_EXCEEDED", remaining: typeof e.details.remaining === "number" ? e.details.remaining : 10 };
      case "ACTIVE_ORDER_EXISTS": {
        const id = typeof e.details.activeOrderId === "string" && UUID.test(e.details.activeOrderId) ? e.details.activeOrderId : null;
        return { ok: false, code: "ACTIVE_ORDER_EXISTS", activeOrderId: id };
      }
      case "IDENTITY_SESSION_TIME_INSUFFICIENT":
        return { ok: false, code: "IDENTITY_SESSION_TIME_INSUFFICIENT" };
      case "IDENTITY_SESSION_REQUIRED":
      case "SESSION_PURPOSE_MISMATCH":
      case "IDENTITY_VERIFICATION_FAILED":
      case "BROWSER_BINDING_MISMATCH":
        return { ok: false, code: "IDENTITY_SESSION_REQUIRED" };
      case "SALES_NOT_OPEN":
      case "NOT_FOUND":
        return { ok: false, code: "SALES_NOT_OPEN" };
      case "ORDER_CREATION_LIMITED":
      case "RATE_LIMITED":
        return { ok: false, code: "ORDER_CREATION_LIMITED", retryAfterSec: e.retryAfterSec };
      case "DATABASE_BUSY":
      case "RATE_LIMIT_UNAVAILABLE":
      case "REQUEST_IN_PROGRESS":
        return { ok: false, code: "BUSY" };
      case "NETWORK_ERROR":
        return { ok: false, code: "NETWORK" };
      case "VALIDATION_FAILED":
      case "IDEMPOTENCY_KEY_REUSED":
      case "IDEMPOTENCY_KEY_INVALID":
        return { ok: false, code: "INVALID_REQUEST" };
      default:
        return { ok: false, code: "BUSY" };
    }
  }
}

/**
 * 결제 전 취소(POST /orders/{id}/cancel, D-001 좌석 변경 = 취소 후 재예매). 멱등: 이미 취소·만료된 주문은 그 상태를 돌려준다.
 * 결과 상태는 서버 응답(CANCELED / EXPIRED)으로만 정한다. 결제 확인 중인 주문은 서버가 거부한다.
 */
export async function cancelOrder(orderId: string): Promise<{ ok: true; status: string } | { ok: false; code: string; message: string }> {
  try {
    const r = await apiPost<{ status?: unknown }>(`/orders/${encodeURIComponent(orderId)}/cancel`, {});
    return { ok: true, status: typeof r?.status === "string" ? r.status : "UNKNOWN" };
  } catch (e) {
    if (e instanceof IdentityApiError) return { ok: false, code: e.code, message: e.message };
    return { ok: false, code: "NETWORK", message: "네트워크 연결을 확인한 뒤 다시 시도해 주세요." };
  }
}
