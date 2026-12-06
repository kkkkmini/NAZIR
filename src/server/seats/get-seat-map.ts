import "server-only";
import { connection } from "next/server";
import { devPreviewEnabled } from "@/server/dev/dev-preview";
import type { OrderViewResult } from "@/server/orders/order-types";
import { appCatalogDeps } from "@/server/catalog/app-deps";
import { catalogSource } from "@/server/catalog/catalog-source";
import { loadCurrentShowRef } from "@/server/catalog/current-show";
import { getPublicSeatMap } from "@/server/catalog/public-catalog";
import { toSeatView } from "./seat-adapter";
import type { QuotaView, SeatMapResult } from "./seat-types";
import { headers } from "next/headers";
import { bindLayout } from "@/components/seats/venue/venue-layout";
import { bookingTxDeps } from "@/server/booking/app-deps";
import { readCredentials } from "@/server/booking/order-read-access";
import { getMyQuota } from "@/server/booking/quota-read";
import { AppError } from "@/server/lib/errors";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A3-3 좌석 배치·상태 조회. 출처는 catalogSource()가 정한다.
 * - "db": 공개 좌석 서비스(getPublicSeatMap, Step 3)를 toSeatView로 변환한 읽기 전용 결과("live-readonly").
 *   회차는 현재 공연(공개 공연 1개)에 속하고 서버 sellable이어야 한다. 구매 한도·좌석 확보는 Step 5 연결 전이라 없다.
 * - "dev-fixture"(local/test 기본): [DEV] 개발용 좌석·구매 가능 수·확보 시뮬레이션.
 * - "none": "not-ready". 판매 가능한 회차가 아니면 "invalid-session". DB 오류는 던진다.
 */
export async function getSeatMap(sessionId: string | undefined): Promise<SeatMapResult> {
  await connection();
  const source = catalogSource();
  if (source.kind === "db") {
    if (!sessionId || !UUID.test(sessionId)) return { kind: "invalid-session" };
    // 성능: 구매 한도 조회 ∥ [현재 공연 판정(공연 ID·slug + DB 시각, 병렬) → 좌석 조회].
    // 한도 조회는 읽기 전용(쓰기·세션 연장 없음)이라 회차 검증 전에 시작해도 안전하다. 회차가 유효할 때만 결과를 쓴다.
    const quotaP = readQuota(sessionId).then((v) => ({ ok: true as const, v }), (e: unknown) => ({ ok: false as const, e }));
    const current = await loadCurrentShowRef();
    if (current.kind !== "show") return { kind: "not-ready" };
    const { db } = appCatalogDeps();
    const map = await getPublicSeatMap(db, sessionId, current.now, current.slug);
    if (!map) return { kind: "invalid-session" };
    if (!map.session.sellable) {
      const st = map.session.status;
      return st === "NOT_PUBLIC" ? { kind: "invalid-session" } : { kind: "not-sellable", status: st };
    }
    const qr = await quotaP;
    if (!qr.ok) throw qr.e;
    const quota = qr.v;
    const seats = map.seats.map(toSeatView);
    return {
      kind: "live",
      sessionId: map.session.id,
      sessionStartsAt: map.session.startsAt,
      seats,
      layout: bindLayout(map.seatMap.version, seats),
      // 본인인증 순서 개선(2026-12-04): 인증 전에도 좌석 배치를 보고 "희망 좌석"을 고를 수 있다(점유 아님).
      // 그때 quota는 회차의 1회 주문 최대 좌석 수(서버 값)만 쓰고, 확보 버튼은 본인인증으로 안내한다.
      // 실제 확보는 인증 후 POST /orders가 다시 검증한다(인증·CSRF·한도·진행 중 주문·이중 판매 방지 그대로).
      quota:
        quota.kind === "ok"
          ? quota.quota
          : { seatLimit: map.session.maxSeatsPerOrder, countedSeats: 0, remaining: map.session.maxSeatsPerOrder, activeOrderId: null },
      identity: quota.kind === "ok" ? "verified" : { required: quota.reason },
      testData: source.testData,
    };
  }
  if (source.kind === "none" || !devPreviewEnabled()) return { kind: "not-ready" };
  const session = await findDevSession(sessionId);
  if (!session) return { kind: "invalid-session" };
  const { devSeatMap } = await import("@/server/dev/dev-seat-fixture");
  return { kind: "dev-fixture", sessionId: session.id, sessionStartsAt: session.startsAt, ...devSeatMap(session.id, Date.now()) };
}

/** A3-4·A3-5: 주문 상태 조회(실제로는 GET /orders/{id}, GET /orders/{id}/payments/{paymentId}). */
export async function getOrderView(orderId: string | undefined): Promise<OrderViewResult> {
  await connection();
  if (!devPreviewEnabled()) return { kind: "not-ready" };
  if (!orderId) return { kind: "not-found" };
  const { devOrderView } = await import("@/server/dev/dev-seat-fixture");
  const order = devOrderView(orderId, Date.now());
  if (!order) return { kind: "not-found" };
  const session = await findDevSession(order.sessionId, { anyState: true });
  return { kind: "dev-order", ...order, sessionStartsAt: session?.startsAt ?? "" };
}

export async function findDevSession(sessionId: string | undefined, opts: { anyState?: boolean } = {}) {
  if (!sessionId) return null;
  const { devSessionFixture } = await import("@/server/dev/dev-session-fixture");
  return devSessionFixture(new Date()).find((s) => s.id === sessionId && (opts.anyState || s.sellable)) ?? null;
}

/** A3-4 결제수단 목록(실제로는 GET /payment-methods). */
export async function getPaymentMethods(): Promise<import("@/server/orders/order-types").PaymentMethodsResult> {
  await connection();
  if (!devPreviewEnabled()) return { kind: "not-ready" };
  const { DEV_PAYMENT_METHODS } = await import("@/server/dev/dev-payment-methods");
  return { kind: "dev-fixture", methods: DEV_PAYMENT_METHODS };
}

/**
 * GET /sessions/{id}/my-quota를 같은 서비스로 직접 읽는다(이 요청의 쿠키 그대로). 쓰기·세션 연장 없음.
 * 인증 세션 없음·조회용(LOOKUP) 세션·다른 브라우저는 "identity-required"로 돌려 A3-2로 안내한다. 그 밖의 오류는 던진다.
 */
async function readQuota(sessionId: string): Promise<{ kind: "ok"; quota: QuotaView } | { kind: "identity-required"; reason: "missing" | "lookup-only" | "other-browser" }> {
  try {
    const cookie = (await headers()).get("cookie");
    const q = await getMyQuota(bookingTxDeps(), readCredentials(cookie), sessionId);
    return { kind: "ok", quota: q };
  } catch (e) {
    if (e instanceof AppError) {
      if (e.code === "IDENTITY_SESSION_REQUIRED" || e.code === "BROWSER_BINDING_REQUIRED") return { kind: "identity-required", reason: "missing" };
      if (e.code === "SESSION_PURPOSE_MISMATCH") return { kind: "identity-required", reason: "lookup-only" };
      if (e.code === "BROWSER_BINDING_MISMATCH") return { kind: "identity-required", reason: "other-browser" };
    }
    throw e;
  }
}
