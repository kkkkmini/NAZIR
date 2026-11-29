import { AppError, retryAfterHeader, toErrorResponse } from "../lib/errors";
import { normalizeOrderId, readCredentials } from "./order-read-access";
import { listOrders, getOrder, getConfirmation, parsePage, type PiiKeys } from "./order-read";
import type { BookingTxDeps } from "./tx";

export async function handleOrderRead(
  request: Request, deps: () => BookingTxDeps, mode: "list" | "detail" | "confirmation", rawId?: string, keys?: PiiKeys,
): Promise<Response> {
  const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
  try {
    const id = mode === "list" ? undefined : normalizeOrderId(rawId ?? "");
    const c = readCredentials(request.headers.get("cookie"), id);
    const page = mode === "list" ? parsePage(request.url) : 1;
    const result = mode === "list" ? await listOrders(deps(), c, page)
      : mode === "detail" ? await getOrder(deps(), c, id!, keys)
      : await getConfirmation(deps(), c, id!, keys);
    return Response.json(result, { headers });
  } catch (e) {
    if (!(e instanceof AppError)) console.error("[order-read] failed:", e instanceof Error ? e.name : typeof e);
    const { status, body } = toErrorResponse(e);
    return Response.json(body, { status, headers: { ...headers, ...retryAfterHeader(e) } });
  }
}
