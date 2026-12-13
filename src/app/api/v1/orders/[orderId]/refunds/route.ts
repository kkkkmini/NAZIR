import { connection } from "next/server";
import { customerRefundDeps } from "@/server/booking/customer-refund-app-deps";
import { handleCustomerRefund } from "@/server/booking/customer-refund-route";

export async function GET(request: Request, ctx: RouteContext<"/api/v1/orders/[orderId]/refunds">) {
  await connection();
  const { orderId } = await ctx.params;
  return handleCustomerRefund(request, orderId.toLowerCase(), "read", customerRefundDeps);
}
