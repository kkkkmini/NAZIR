import { connection } from "next/server";
import { returnAppDeps } from "@/server/payments/payment-app-deps";
import { handleTossReturn } from "@/server/payments/return-route";

/** Toss payment window success / fail redirect: neutral hand-off to the result page, no state change (API_SPEC §3.4). */
export async function GET(request: Request, ctx: RouteContext<"/api/v1/payments/return/toss/[result]">) {
  await connection();
  const { result } = await ctx.params;
  return handleTossReturn(request, { result }, returnAppDeps);
}
