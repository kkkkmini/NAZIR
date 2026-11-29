import { connection } from "next/server";
import { statusAppDeps } from "@/server/payments/app-deps";
import { handlePaymentStatus } from "@/server/payments/status-route";

/** Payment status of an order the caller may access (API_SPEC §4.8). Request time only, never cached. */
export async function GET(request: Request, ctx: RouteContext<"/api/v1/orders/[orderId]/payments/[paymentId]">) {
  await connection();
  const { orderId, paymentId } = await ctx.params;
  return handlePaymentStatus(request, { orderId, paymentId }, statusAppDeps);
}
