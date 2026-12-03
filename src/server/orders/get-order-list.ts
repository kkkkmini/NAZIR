import "server-only";
import { connection } from "next/server";
import { catalogSource } from "@/server/catalog/catalog-source";
import { devPreviewEnabled } from "@/server/dev/dev-preview";
import { getLiveOrderList } from "./live-orders";
import type { OrderListResult } from "./order-list-types";

/**
 * A4-2 내 예매 목록 조회.
 * - DB 출처(운영·NAZIR_CATALOG_SOURCE=db): 실제 GET /orders(Step 7). 인증 세션이 없으면 "identity-required"(A4-1).
 * - 출처 없음: "not-ready".
 * - local/test [DEV] fixture: preview가 "list"/"empty"일 때만 고정 샘플. 샘플 모듈은 이때만 동적으로 불러온다.
 */
export async function getOrderList(preview: string | null, page = 1): Promise<OrderListResult> {
  await connection();
  const source = catalogSource();
  if (source.kind === "db") return getLiveOrderList(page);
  if (source.kind === "none" || !devPreviewEnabled()) return { kind: "not-ready" };
  if (preview !== "list" && preview !== "empty") return { kind: "not-ready" };
  const { devOrderListSample } = await import("@/server/dev/dev-order-list-fixture");
  return { kind: "dev-sample", ...devOrderListSample(Date.now(), preview) };
}
