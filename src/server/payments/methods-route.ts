/**
 * GET /api/v1/payment-methods (API_SPEC §4.6, D-012): the methods offered right now, from the single method
 * configuration. Public (no cookie), `no-store`. A configuration error answers 500 and offers nothing (fail-closed).
 */
import { toErrorResponse } from "../lib/errors";
import { publicPaymentMethods, type PaymentMethodConfig } from "./method-config";

export function handlePaymentMethods(config: () => PaymentMethodConfig): Response {
  try {
    return Response.json(publicPaymentMethods(config()), { status: 200, headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("[payment-methods] configuration unavailable:", e instanceof Error ? e.name : typeof e);
    const { status, body } = toErrorResponse(e);
    return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
  }
}
