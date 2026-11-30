import { connection } from "next/server";
import { returnAppDeps } from "@/server/payments/payment-app-deps";
import { handleTossReturn } from "@/server/payments/return-route";

/**
 * Toss payment window success / fail redirect (API_SPEC §3.4, §4.7). success runs Tx1 → PG confirm → Tx2; the confirm
 * call may wait up to TOSS_CONFIRM_TIMEOUT_MS (A-031, 60 s) — the hosting plan's function limit must cover it (E-007).
 */
export const maxDuration = 90;

export async function GET(request: Request, ctx: RouteContext<"/api/v1/payments/return/toss/[result]">) {
  await connection();
  const { result } = await ctx.params;
  return handleTossReturn(request, { result }, returnAppDeps);
}
