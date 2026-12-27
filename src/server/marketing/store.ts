import "server-only";
import { getPrisma } from "@/server/db/client";
import { sha256Hex } from "@/server/lib/crypto/hmac";
import { isValidToken, readCookie } from "@/server/lib/cookies";
import { MARKETING_VERSION, MARKETING_RETENTION_END, UNKNOWN_TOUCH, type Touch } from "@/shared/marketing";
export const MARKETING_COOKIE = "__Host-nz_mkt";
export function marketingToken(request: Request) {
  const token = readCookie(request.headers.get("cookie"), MARKETING_COOKIE);
  return isValidToken(token) ? token : null;
}
export async function consentVisitor(token: string, touch: Touch | null) {
  const db = getPrisma();
  await db.$transaction(async tx => {
    const visitor = await tx.marketingVisitor.create({ data: {
      tokenHash: sha256Hex(token), consentVersion: MARKETING_VERSION,
      expiresAt: new Date(MARKETING_RETENTION_END),
    }});
    await tx.marketingVisit.create({data:{visitorId:visitor.id,touch:touch??UNKNOWN_TOUCH}});
  });
}
/** Serialize the session decision per visitor, not per operational order. */
export async function recordVisit(token: string, touch: Touch | null): Promise<boolean> {
  return getPrisma().$transaction(async tx => {
    const [visitor] = await tx.$queryRaw<{id:string}[]>`
      SELECT id FROM marketing_visitors WHERE token_hash=${sha256Hex(token)} AND consent_version=${MARKETING_VERSION}
        AND expires_at>clock_timestamp() FOR UPDATE`;
    if (!visitor) return false;
    if (!touch) return true;
    const last = await tx.marketingVisit.findFirst({where:{visitorId:visitor.id},orderBy:[{createdAt:"desc"},{id:"desc"}]});
    const now = new Date();
    const recent = last && now.getTime()-last.lastSeenAt.getTime()<30*60*1000;
    // A direct refresh inside a session must not erase the campaign that brought the visitor.
    const sameFields = last && Object.entries(touch).every(([key,value])=>(last.touch as Record<string,unknown>)[key]===value);
    if (recent && (sameFields || touch.source==="direct")) {
      await tx.marketingVisit.update({where:{id:last.id},data:{lastSeenAt:now}});
    } else {
      await tx.marketingVisit.create({data:{visitorId:visitor.id,touch}});
    }
    return true;
  });
}
/** A successful new order only. Snapshot at order creation; replays and old orders remain unchanged. */
export async function attributeOrder(token: string, orderId: string) {
  await getPrisma().$executeRaw`
    INSERT INTO marketing_order_attributions(order_id, visitor_id, first_touch, last_touch)
    SELECT o.id, v.id, first_visit.touch, last_visit.touch
      FROM orders o
      JOIN marketing_visitors v ON v.token_hash=${sha256Hex(token)}
        AND v.consent_version=${MARKETING_VERSION} AND v.expires_at>clock_timestamp()
      CROSS JOIN LATERAL (SELECT touch FROM marketing_visits WHERE visitor_id=v.id AND created_at<=o.created_at ORDER BY created_at,id LIMIT 1) first_visit
      CROSS JOIN LATERAL (SELECT touch FROM marketing_visits WHERE visitor_id=v.id AND created_at<=o.created_at ORDER BY created_at DESC,id DESC LIMIT 1) last_visit
      WHERE o.id=${orderId}::uuid AND o.created_at>=v.consented_at
      ON CONFLICT(order_id) DO NOTHING`;
}
/** Match NAZIR's RESTRICT-only foreign key contract; delete only analytics records explicitly. */
export async function withdrawVisitor(token: string) {
  return getPrisma().$transaction(async tx=>{
    const [v]=await tx.$queryRaw<{id:string}[]>`SELECT id FROM marketing_visitors WHERE token_hash=${sha256Hex(token)} FOR UPDATE`;
    if (!v) return;
    await tx.marketingOrderAttribution.deleteMany({where:{visitorId:v.id}});
    await tx.marketingVisit.deleteMany({where:{visitorId:v.id}});
    await tx.marketingVisitor.delete({where:{id:v.id}});
  });
}
export async function deleteExpiredVisitors() {
  return getPrisma().$transaction(async tx=>{
    const rows=await tx.$queryRaw<{id:string}[]>`SELECT id FROM marketing_visitors WHERE expires_at<=clock_timestamp() FOR UPDATE`;
    const ids=rows.map(row=>row.id);
    await tx.marketingOrderAttribution.deleteMany({where:{visitorId:{in:ids}}});
    await tx.marketingVisit.deleteMany({where:{visitorId:{in:ids}}});
    return tx.marketingVisitor.deleteMany({where:{id:{in:ids}}});
  });
}
