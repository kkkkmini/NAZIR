import { connection } from "next/server";
import { returnAppDeps } from "@/server/payments/app-deps";
import { handlePaymentReturn } from "@/server/payments/return-route";

/** PG fail return (API_SPEC §4.7): server-side processing, then 303 to a same-origin page. Never cached. */
export async function GET(request: Request, ctx: RouteContext<"/payments/return/[provider]/fail">) {
  await connection();
  const { provider } = await ctx.params;
  return handlePaymentReturn(request, provider, "fail", returnAppDeps);
}

export async function POST(request: Request, ctx: RouteContext<"/payments/return/[provider]/fail">) {
  await connection();
  const { provider } = await ctx.params;
  return handlePaymentReturn(request, provider, "fail", returnAppDeps);
}
