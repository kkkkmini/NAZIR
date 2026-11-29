import { connection } from "next/server";
import { getPaymentMethodConfig } from "@/server/payments/app-deps";
import { handlePaymentMethods } from "@/server/payments/methods-route";

/** Payment methods offered right now (API_SPEC §4.6, D-012). Request time only, never cached. */
export async function GET() {
  await connection();
  return handlePaymentMethods(getPaymentMethodConfig);
}
