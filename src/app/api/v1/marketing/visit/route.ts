import { marketingEnabled } from "@/server/marketing/config";
import { consentVisitor, MARKETING_COOKIE, marketingToken, recordVisit, withdrawVisitor } from "@/server/marketing/store";
import { MARKETING_VERSION, marketingCookieSeconds, classifyTouch } from "@/shared/marketing";
import { newBindingValue, serializeHostCookie, serializeHostCookieDeletion } from "@/server/lib/cookies";
import { getRateLimit } from "@/server/rate-limit/app-deps";
import { resolveClientIp } from "@/server/rate-limit/client-ip";

const reply = (status:number, cookie?:string) => new Response(null,{status,headers:{"Cache-Control":"no-store",...(cookie?{"Set-Cookie":cookie}:{})}});
export async function POST(request:Request) {
  // Same-origin writes only, even when cookies are present.
  if (request.headers.get("origin") !== new URL(request.url).origin || request.headers.get("sec-fetch-site")==="cross-site") return reply(403);
  if (!(request.headers.get("content-type")??"").startsWith("application/json")) return reply(415);
  if (Number(request.headers.get("content-length")??0)>2048) return reply(413);
  try {
    const raw=await request.text(); if (Buffer.byteLength(raw)>2048) return reply(413);
    let data; try {data=JSON.parse(raw);} catch {return reply(400);}
    if (!data || typeof data!=="object" || Array.isArray(data)) return reply(400);
    const token=marketingToken(request);
    // Withdrawal remains available even when collection is disabled.
    if (data.action==="withdraw") {
      if (token) await withdrawVisitor(token);
      return reply(204,serializeHostCookieDeletion(MARKETING_COOKIE));
    }
    if (!marketingEnabled()) return reply(503);
    const rate=getRateLimit();
    await rate.limiter.enforce("marketing.visit.ip",[["ip",resolveClientIp(request.headers,rate.config.ipSource)]]);
    if (data.action==="visit") return reply(token && await recordVisit(token,classifyTouch(data.touch)) ? 204 : 409);
    if (data.action!=="consent" || data.version!==MARKETING_VERSION || data.analytics!==true || data.overseas!==true || data.ageEligible!==true) return reply(400);
    if (token && await recordVisit(token,classifyTouch(data.touch))) return reply(204);
    const next=newBindingValue();
    await consentVisitor(next,classifyTouch(data.touch));
    return reply(204,serializeHostCookie(MARKETING_COOKIE,next,marketingCookieSeconds()));
  } catch { return reply(503); }
}
