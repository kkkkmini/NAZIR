import { connection } from "next/server";
import { startPaymentAppDeps } from "@/server/payments/payment-app-deps";
import { handleStartPayment } from "@/server/payments/start-payment-route";

/** Start a payment attempt for a PENDING order (API_SPEC §4.6). Request time only, never cached. */
export async function POST(request: Request, ctx: RouteContext<"/api/v1/orders/[orderId]/payments">) {
  await connection();
  const { orderId } = await ctx.params;
  return handleStartPayment(request, { orderId }, startPaymentAppDeps);
}
