import "server-only";
import { after } from "next/server";
import { marketingEnabled } from "../marketing/config";
import { attributeOrder, marketingToken } from "../marketing/store";
import { getSecurityConfig } from "../identity/app-deps";
import { loadKeyring } from "../lib/secrets";
import { getRateLimit, prismaExecutor } from "../rate-limit/app-deps";
import { resolveClientIp } from "../rate-limit/client-ip";
import { AppError } from "../lib/errors";
import { bookingTxDeps } from "./app-deps";
import type { CreateOrderDeps } from "./create-order";
import { RateLimitConfigUnavailable, type OrderRouteDeps } from "./order-route";

/**
 * Application wiring of POST /api/v1/orders. Everything is resolved per request: a missing or invalid key fails that
 * request closed (rate-limit configuration → 503 RATE_LIMIT_UNAVAILABLE; other configuration → generic 500), never
 * skips a check. The rate limiter's keys and policies are used on the order transaction itself (createOrder).
 */
export const orderAppDeps: OrderRouteDeps = {
  security: getSecurityConfig,
  onCreated: (request,orderId) => {
    if (!marketingEnabled()) return;
    const token=marketingToken(request);
    if (token) after(async()=>{try {await attributeOrder(token,orderId);} catch {console.warn("MARKETING_ATTRIBUTION_FAILED");}});
  },
  limitRequest: async (request, tokenHash, bindingHash) => {
    let rate:ReturnType<typeof getRateLimit>, ip:string;
    try { rate=getRateLimit(); ip=resolveClientIp(request.headers,rate.config.ipSource); }
    catch { throw new RateLimitConfigUnavailable(); }
    await rate.limiter.enforce('order.request.ip',[['ip',ip]]);
    let rows:{id:string}[];
    try { rows=await prismaExecutor<{id:string}>(`SELECT id FROM identity_sessions WHERE token_hash=$1 AND browser_binding_hash=$2 AND status='ACTIVE' AND purpose='BOOKING' AND expires_at>clock_timestamp()`,[tokenHash,bindingHash]); }
    catch { throw new AppError('RATE_LIMIT_UNAVAILABLE','일시적으로 요청을 처리할 수 없습니다.'); }
    if(rows.length===1)await rate.limiter.enforce('order.request.session',[['session',rows[0].id]]);
  },
  order: (): CreateOrderDeps => {
    let rateLimit: CreateOrderDeps["rateLimit"];
    try {
      const { config } = getRateLimit();
      rateLimit = { keys: config.keys, policies: config.policies };
    } catch {
      throw new RateLimitConfigUnavailable();
    }
    return { tx: bookingTxDeps(), piiKeys: loadKeyring(process.env, "NAZIR_PII_ENC"), rateLimit };
  },
};
