import {aggregateKpiEnabled} from "@/server/config/aggregate-kpi";
import {getPrisma} from "@/server/db/client";
import {getRateLimit} from "@/server/rate-limit/app-deps";
import {resolveClientIp} from "@/server/rate-limit/client-ip";
import {valid,bucketKst} from "@/shared/kpi";

const reply=(status:number)=>new Response(null,{status,headers:{"Cache-Control":"no-store"}});
const maxBytes=256;
async function readSmall(req:Request):Promise<string|null>{
  if(Number(req.headers.get("content-length")||0)>maxBytes||!req.body)return null;
  const reader=req.body.getReader();
  const decoder=new TextDecoder();
  let size=0,raw="";
  while(true){
    const {value,done}=await reader.read();
    if(done)break;
    size+=value.byteLength;
    if(size>maxBytes){await reader.cancel();return null;}
    raw+=decoder.decode(value,{stream:true});
  }
  return raw+decoder.decode();
}

export async function POST(req:Request) {
  const now=Date.now();
  if(!aggregateKpiEnabled(process.env,now))return reply(404);
  if(new URL(req.url).origin!=="https://nazirticket.com"||
     req.headers.get("origin")!=="https://nazirticket.com"||
     (req.headers.has("sec-fetch-site")&&req.headers.get("sec-fetch-site")!=="same-origin"))return reply(403);
  if(req.headers.get("sec-gpc")==="1"||req.headers.get("dnt")==="1")return reply(204);
  if(req.headers.get("content-type")!=="application/json")return reply(415);
  try{
    const raw=await readSmall(req);
    if(raw===null)return reply(413);
    const fields:unknown=JSON.parse(raw);
    if(!valid(fields))return reply(400);
    const [hour,source,campaign,creative,device,event]=fields;
    const bucket=bucketKst(hour,now);
    if(!bucket)return reply(400);
    // Reuse established request-abuse protection. HMAC key only in the existing
    // rate-limit store; no IP, cookie, identity or order ID enters this table.
    const rate=getRateLimit();
    await rate.limiter.enforce("marketing.visit.ip",[["ip",resolveClientIp(req.headers,rate.config.ipSource)]]);
    await getPrisma().$executeRaw`
      INSERT INTO public.marketing_counts(day,hour,source,campaign,creative,device,event,hits)
      VALUES (${bucket.day}::date,${bucket.hour}::smallint,${source},${campaign},${creative},${device},${event},1)
      ON CONFLICT(day,hour,source,campaign,creative,device,event)
      DO UPDATE SET hits=marketing_counts.hits+1`;
    return reply(204);
  }catch(error){
    if(error instanceof SyntaxError)return reply(400);
    if(error && typeof error==="object" && "code" in error && error.code==="RATE_LIMITED")return reply(429);
    return reply(503);
  }
}
