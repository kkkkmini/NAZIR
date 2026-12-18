import {withOperationalBackup} from "@/server/outbox/operational-backup-after";
import { connection } from "next/server";
import { customerRefundDeps } from "@/server/booking/customer-refund-app-deps";
import { handleCustomerRefund } from "@/server/booking/customer-refund-route";

export const maxDuration=60;
export async function POST(request: Request, ctx: RouteContext<"/api/v1/orders/[orderId]/refund-request">) {
  await connection();
  const { orderId } = await ctx.params;
  return withOperationalBackup(handleCustomerRefund(request, orderId.toLowerCase(), "request", customerRefundDeps));
}
