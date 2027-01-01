import {connection} from 'next/server'
import {requireAdminInTx} from '@/server/admin/session-store'
import {adminReadDeps} from '@/server/admin/read-app-deps'
import {token,unauthorized,unavailable,response,failure} from '@/server/admin/auth-route'
import {isValidToken} from '@/server/lib/cookies'
import {stagingQaAllowed} from '@/server/config/manual-transfer-preview'
import type {Report} from '@/shared/sales-analysis'

// Single statement snapshot. Identifiers used for grouping never reach the browser.
const reportSql = `
WITH inventory AS (
 SELECT to_char(h.starts_at AT TIME ZONE 'Asia/Seoul','YYYY-MM-DD HH24:MI') AS show,
 s.svg_seat_id AS key,ss.status,ss.sold_order_item_id AS item
 FROM session_seats ss JOIN seats s ON s.id=ss.seat_id JOIN show_sessions h ON h.id=ss.show_session_id
), purchases AS (
 SELECT v.show,to_char(o.paid_at AT TIME ZONE 'Asia/Seoul','YYYY-MM-DD') AS day,
 extract(isodow FROM o.created_at AT TIME ZONE 'Asia/Seoul')::int-1 AS weekday,
 extract(hour FROM o.created_at AT TIME ZONE 'Asia/Seoul')::int AS hour,
 coalesce(o.discount_kind::text,'NONE') AS discount,count(*) AS size,sum(i.price) AS revenue
 FROM inventory v JOIN order_items i ON i.id=v.item JOIN orders o ON o.id=i.order_id
 WHERE v.status='SOLD' AND o.paid_at IS NOT NULL GROUP BY v.show,o.id
), sales AS (
 SELECT show,day,weekday,hour,discount,size,count(*) AS orders,sum(revenue) AS revenue
 FROM purchases GROUP BY show,day,weekday,hour,discount,size
), traffic AS (
 SELECT day,source,device,event,campaign,creative,sum(hits) AS hits
 FROM public.marketing_counts WHERE day >= (now() AT TIME ZONE 'Asia/Seoul')::date-27
 AND event IN ('visit','start','seats','order')
 GROUP BY day,source,device,event,campaign,creative
)
SELECT to_char(now() AT TIME ZONE 'Asia/Seoul','YYYY-MM-DD HH24:MI') AS "asOf",
 coalesce((SELECT jsonb_agg(to_jsonb(sales)) FROM sales),'[]') AS sales,
 coalesce((SELECT jsonb_agg(to_jsonb(inventory)-'item') FROM inventory),'[]') AS seats,
 coalesce((SELECT jsonb_agg(to_jsonb(traffic)) FROM traffic),'[]') AS traffic`

export async function GET(request:Request){
 await connection()
 try{
  if(!stagingQaAllowed(process.env))return unavailable()
  const deps=adminReadDeps(request)
  const session=token(request)
  if(!deps.allowPasswordOnly||!isValidToken(session))return unauthorized()
  const report=await deps.tx(async tx=>{
   if(!await requireAdminInTx(tx,session,'READ',deps.allowPasswordOnly))return null
   return (await tx<Report>(reportSql,[]))[0]
  })
  return report?response(report,200):unauthorized()
 }catch(error){return failure(error)}
}
