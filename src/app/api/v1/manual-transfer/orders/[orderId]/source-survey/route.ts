import { connection } from "next/server";
import { orderAppDeps } from "@/server/booking/order-app-deps";
import { handleOrderSourceSurvey } from "@/server/marketing/order-source-survey";
export async function POST(request: Request, {params}: {params: Promise<{orderId:string}>}) {
  await connection();
  return handleOrderSourceSurvey(request, orderAppDeps, (await params).orderId);
}
