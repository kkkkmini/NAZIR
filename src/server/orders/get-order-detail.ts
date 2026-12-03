import "server-only";
import { connection } from "next/server";
import { catalogSource } from "@/server/catalog/catalog-source";
import { devPreviewEnabled } from "@/server/dev/dev-preview";
import { getLiveOrderDetail } from "./live-orders";
import type { OrderDetailResult } from "./order-list-types";

/**
 * A3-5·A4-3 주문 상세(+PAID 확인서) 조회.
 * - DB 출처: 실제 GET /orders/{id}·/confirmation(Step 7). 예매·조회 인증 또는 이 주문의 접근 세션만 허용.
 * - 출처 없음: "not-ready". local/test [DEV] fixture: dev-sample-* 고정 샘플만.
 */
export async function getOrderDetail(orderId: string): Promise<OrderDetailResult> {
  await connection();
  const source = catalogSource();
  if (source.kind === "db") return getLiveOrderDetail(orderId);
  if (source.kind === "none" || !devPreviewEnabled()) return { kind: "not-ready" };
  const { devOrderDetailSample } = await import("@/server/dev/dev-order-list-fixture");
  const d = devOrderDetailSample(Date.now(), orderId);
  return d ? { kind: "dev-sample", ...d } : { kind: "not-found" };
}
