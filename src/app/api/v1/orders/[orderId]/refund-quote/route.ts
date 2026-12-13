import { connection } from "next/server";
import { customerRefundDeps } from "@/server/booking/customer-refund-app-deps";
import { handleCustomerRefund } from "@/server/booking/customer-refund-route";

export async function POST(request: Request, ctx: RouteContext<"/api/v1/orders/[orderId]/refund-quote">) {
  await connection();
  const { orderId } = await ctx.params;
  return handleCustomerRefund(request, orderId.toLowerCase(), "quote", customerRefundDeps);
}
