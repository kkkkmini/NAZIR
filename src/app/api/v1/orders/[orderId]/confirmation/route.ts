import { connection } from "next/server";
import { bookingTxDeps } from "@/server/booking/app-deps";
import { handleOrderRead } from "@/server/booking/order-read-route";

export async function GET(request: Request, context: { params: Promise<{ orderId: string }> }) {
  await connection();
  return handleOrderRead(request, bookingTxDeps, "confirmation", (await context.params).orderId);
}
