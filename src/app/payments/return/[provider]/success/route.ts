import { connection } from "next/server";
import { returnAppDeps } from "@/server/payments/app-deps";
import { handlePaymentReturn } from "@/server/payments/return-route";

/** PG success return (API_SPEC §4.7): server-side processing, then 303 to a same-origin page. Never cached. */
export async function GET(request: Request, ctx: RouteContext<"/payments/return/[provider]/success">) {
  await connection();
  const { provider } = await ctx.params;
  return handlePaymentReturn(request, provider, "success", returnAppDeps);
}

export async function POST(request: Request, ctx: RouteContext<"/payments/return/[provider]/success">) {
  await connection();
  const { provider } = await ctx.params;
  return handlePaymentReturn(request, provider, "success", returnAppDeps);
}
