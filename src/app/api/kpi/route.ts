import { stagingQaAllowed } from "@/server/config/manual-transfer-preview";
import { getPrisma } from "@/server/db/client";
import { valid, answers } from "@/shared/kpi";

export async function POST(req: Request) {
  const reply=(status:number)=>new Response(null,{status});
  if(!stagingQaAllowed(process.env)) return reply(404);
  if(req.headers.get("origin")!==new URL(req.url).origin ||
    req.headers.get("content-type")!=="application/json" ||
    Number(req.headers.get("content-length"))>256) return reply(403);
  const raw=await req.text();
  if(raw.length>256)return reply(400);
  const fields=await Promise.resolve().then(()=>JSON.parse(raw)).catch(()=>null);
  if(!valid(fields))return reply(400);
  const [hour,source,campaign,creative,device,event]=fields;
  const now=Math.floor(Date.now()/3600000);
  const bucket=answers.includes(event)?Math.floor((now+9)/24)*24-9:hour;
  if(!answers.includes(event)&&(bucket>now||bucket<now-24))return reply(400);
  const date=new Date((bucket+9)*3600000);
  try {
    await getPrisma().$executeRaw`
      INSERT INTO public.marketing_counts(day,hour,source,campaign,creative,device,event,hits)
      VALUES (${date.toISOString().slice(0,10)}::date,${date.getUTCHours()}::smallint,${source},${campaign},${creative},${device},${event},1)
      ON CONFLICT(day,hour,source,campaign,creative,device,event)
      DO UPDATE SET hits=marketing_counts.hits+1`;
    return reply(204);
  } catch { return reply(503); }
}
