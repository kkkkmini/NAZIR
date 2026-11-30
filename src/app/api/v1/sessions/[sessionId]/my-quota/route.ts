import { connection } from "next/server";
import { bookingTxDeps } from "@/server/booking/app-deps";
import { handleMyQuota } from "@/server/booking/quota-read";

export async function GET(request: Request, context: { params: Promise<{ sessionId: string }> }) {
  await connection();
  return handleMyQuota(request, bookingTxDeps, (await context.params).sessionId);
}
