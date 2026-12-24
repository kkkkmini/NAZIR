import "server-only";
import { headers } from "next/headers";
import { connection } from "next/server";
import { bookingTxDeps } from "@/server/booking/app-deps";
import { readCredentials } from "@/server/booking/order-read-access";
import { getConfirmation, getOrder, listOrders } from "@/server/booking/order-read";
import { handleGetSession } from "@/server/identity/session";
import { sessionAppDeps } from "@/server/identity/session-app-deps";
import { AppError } from "@/server/lib/errors";
import { loadKeyring } from "@/server/lib/secrets";
import type { OrderDetailResult, OrderDetailView, OrderListItem, OrderListResult } from "./order-list-types";
import type { OrderStatus, PaymentStatus } from "./order-types";

/**
 * A3-5·A4-2·A4-3 실제 주문 조회(Step 7 GET /orders, /orders/{id}, /orders/{id}/confirmation과 같은 서비스).
 * 이 요청의 쿠키(바인딩 + 예매·조회 인증 세션 또는 주문 접근 세션)만으로 권한을 정한다. 화면은 권한을 추측하지 않는다.
 * - 401/403(세션 없음·목적 불일치·다른 브라우저)은 "identity-required", 404는 "not-found". 결제 실패로 해석하지 않는다.
 * - canPay·canCancel은 서버 스냅샷(예매 인증 소유자만 true). 실제 쓰기는 각 API가 잠금 아래 다시 판단한다.
 * - 이름·휴대전화 전체는 본인 세션으로 자기 PAID 상세를 보는 경우만. 복호화 불가·삭제 시 null → 화면은 지어내지 않는다.
 */

const AUTH_CODES = new Set(["IDENTITY_SESSION_REQUIRED", "BROWSER_BINDING_REQUIRED", "BROWSER_BINDING_MISMATCH", "SESSION_PURPOSE_MISMATCH", "ORDER_ACCESS_DENIED"]);

async function cookieHeader(): Promise<string | null> {
  await connection();
  return (await headers()).get("cookie");
}

const piiKeys = () => loadKeyring(process.env, "NAZIR_PII_ENC");

type StepSevenOrder = Awaited<ReturnType<typeof listOrders>>["orders"][number];

function toItem(o: StepSevenOrder): OrderListItem {
  return {
    orderId: o.orderId,
    orderNumber: o.orderNumber,
    status: o.status as OrderStatus,
    paymentMode: o.paymentMode,
    depositDueAt: o.depositDueAt,
    transferPhase: o.transferPhase,
    show: { title: o.showTitle },
    session: { id: o.sessionId, startsAt: o.startsAt },
    venueName: o.venueName,
    items: o.items.map((i) => ({ seatId: i.sessionSeatId, label: i.seatLabel, seatKey: i.seatKey, price: i.price, ticketNumber: i.ticketNumber, ticketStatus: i.ticketStatus, refundStatus: i.refundStatus })),
    totalAmount: o.totalAmount,
    holdExpiresAt: o.status === "PENDING" ? o.holdExpiresAt : null,
    createdAt: o.createdAt,
    canPay: o.canPay,
    canCancel: o.canCancel,
  };
}

/** 인증 세션 표시 이름(GET /identity-session). 없거나 읽을 수 없으면 null — 이름을 지어내지 않는다. */
async function displayName(cookie: string | null): Promise<string | null> {
  if (!cookie) return null;
  try {
    const res = await handleGetSession(new Request("http://localhost/api/v1/identity-session", { headers: { cookie } }), sessionAppDeps);
    if (!res.ok) return null;
    const body = (await res.json()) as { displayName?: unknown; fullName?: unknown };
    // 본인 세션으로 보는 목록·상세: 이름 전체(없으면 마스킹 값).
    return typeof body.fullName === "string" ? body.fullName : typeof body.displayName === "string" ? body.displayName : null;
  } catch {
    return null;
  }
}

export async function getLiveOrderList(page = 1): Promise<OrderListResult> {
  const cookie = await cookieHeader();
  try {
    const r = await listOrders(bookingTxDeps(), readCredentials(cookie), page);
    return {
      kind: "live",
      items: r.orders.map(toItem),
      serverNow: r.serverNow ?? new Date().toISOString(),
      viewer: { purpose: r.viewer.purpose as "BOOKING" | "LOOKUP", displayName: await displayName(cookie) },
      hasMore: r.hasMore,
      page: r.page,
    };
  } catch (e) {
    if (e instanceof AppError && AUTH_CODES.has(e.code)) return { kind: "identity-required" };
    throw e;
  }
}

export async function getLiveOrderDetail(orderId: string): Promise<OrderDetailResult> {
  const cookie = await cookieHeader();
  try {
    const c = readCredentials(cookie, orderId);
    const deps = bookingTxDeps();
    const o = await getOrder(deps, c, orderId, piiKeys, true);
    let confirmation: OrderDetailView["confirmation"] = null;
    if (o.status === "PAID" && !(o.paymentMode === "MANUAL_TRANSFER" && o.items.length > 0 && o.items.every(i => i.ticketStatus === "VOID"))) {
      const conf = await getConfirmation(deps, c, orderId, piiKeys);
      if (conf.confirmation) {
        confirmation = {
          items: conf.confirmation.items.map((i) => ({ seatId: i.sessionSeatId, label: i.seatLabel, seatKey: i.seatKey, price: i.price, ticketNumber: i.ticketNumber, ticketStatus: i.ticketStatus })),
          validTicketAmount: conf.confirmation.validTicketAmount,
        };
      }
    }
    const view: OrderDetailView = {
      ...toItem(o),
      orderNumber: o.orderNumber,
      message: null,
      latestPayment: o.latestPayment ? { paymentId: o.latestPayment.paymentId, status: o.latestPayment.status as PaymentStatus } : null,
      customer: o.customer,
      payment: o.payment,
      serverNow: o.serverNow,
      viewer: { purpose: o.viewer.purpose, displayName: o.viewer.purpose === "ORDER_ACCESS" ? null : await displayName(cookie) },
      confirmation,
    };
    return { kind: "live", ...view };
  } catch (e) {
    if (e instanceof AppError) {
      if (e.code === "NOT_FOUND" || e.code === "VALIDATION_FAILED") return { kind: "not-found" };
      if (AUTH_CODES.has(e.code)) return { kind: "identity-required" };
    }
    throw e;
  }
}
