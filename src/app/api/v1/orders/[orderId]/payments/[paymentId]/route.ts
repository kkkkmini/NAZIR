import { connection } from "next/server";
import { bookingTxDeps } from "@/server/booking/app-deps";
import { handlePaymentStatus } from "@/server/payments/payment-status";

/** Payment status of one attempt of the caller's order (API_SPEC §4.8). Request time only, never cached. */
export async function GET(request: Request, ctx: RouteContext<"/api/v1/orders/[orderId]/payments/[paymentId]">) {
  await connection();
  const { orderId, paymentId } = await ctx.params;
  return handlePaymentStatus(request, { orderId, paymentId }, { tx: bookingTxDeps });
}
