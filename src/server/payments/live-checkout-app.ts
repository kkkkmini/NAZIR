import "server-only";
import { cookies } from "next/headers";
import { getRuntimeConfig } from "../config/server-config";
import { bookingTxDeps } from "../booking/app-deps";
import { BINDING_COOKIE, IDENTITY_SESSION_COOKIE, isValidBindingValue, isValidToken } from "../lib/cookies";
import { sha256Hex } from "../lib/crypto/hmac";
import { loadLiveCheckout, type LiveCheckoutResult } from "./live-checkout";

/** The live checkout read for the current request's cookies (same-origin __Host- cookies; never trusted beyond lookup). */
export async function getLiveCheckout(orderId: string): Promise<LiveCheckoutResult> {
  const jar = await cookies();
  const binding = jar.get(BINDING_COOKIE)?.value;
  const token = jar.get(IDENTITY_SESSION_COOKIE)?.value;
  const rc = getRuntimeConfig();
  return loadLiveCheckout(
    {
      tx: bookingTxDeps(),
      provider: rc.payment.kind,
      clientKey: rc.payment.kind === "toss" ? (rc.payment.toss?.clientKey ?? null) : null,
      variantKey: rc.payment.kind === "toss" ? (rc.payment.toss?.variantKey ?? null) : null,
      methods: rc.payment.methods,
    },
    {
      orderId,
      sessionTokenHash: isValidToken(token) ? sha256Hex(token) : null,
      bindingHash: isValidBindingValue(binding) ? sha256Hex(binding!) : null,
    },
  );
}
