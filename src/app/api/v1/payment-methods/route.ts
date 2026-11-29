import { connection } from "next/server";
import { getRuntimeConfig } from "@/server/config/server-config";
import { toErrorResponse } from "@/server/lib/errors";
import { publicPaymentMethods } from "@/server/payments/method-policy";

/**
 * GET /api/v1/payment-methods (API_SPEC §4.0): the server allowlist (the same configuration Tx2 judges approvals
 * against). Selection happens in the provider window; whether the provider actually exposes each method is
 * `providerActivation: "UNVERIFIED"`. Public, no personal data.
 */
export async function GET() {
  await connection();
  try {
    return Response.json(publicPaymentMethods(getRuntimeConfig().payment.methods), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("[payment-methods] configuration unavailable:", e instanceof Error ? e.name : typeof e);
    const { status, body } = toErrorResponse(e);
    return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
  }
}
