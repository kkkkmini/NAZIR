import { connection } from "next/server";
import { mockCheckoutAppDeps } from "@/server/payments/app-deps";
import { handleMockCheckout } from "@/server/payments/mock-checkout";

/** Mock payment window (local/test + Mock provider only; 404 elsewhere). */
export async function POST(request: Request) {
  await connection();
  return handleMockCheckout(request, mockCheckoutAppDeps);
}
