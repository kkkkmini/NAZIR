import type {SqlExecutor} from "../db/sql";
import type {SmsConfig} from "./config";
import type {DeliveryResult,SmsKind} from "./provider";
export type Candidate={id:string;kind:SmsKind;customer_phone:string;starts_at:Date};
export async function claimMessages(tx:SqlExecutor, config:SmsConfig, limit:number):Promise<Candidate[]>{
 // Serialize quota accounting across cron and request hooks, then reserve each event exactly once.
 await tx("SELECT 1 AS locked FROM pg_advisory_xact_lock(16299122,16202)",[]);
 await tx("UPDATE sms_deliveries SET status='UNKNOWN',failure_code='INTERRUPTED',updated_at=clock_timestamp() WHERE status='SENDING' AND created_at<clock_timestamp()-interval '5 minutes' RETURNING id",[]);
 const [used]=await tx<{count:number}>( "SELECT count(*)::int AS count FROM sms_deliveries WHERE created_at>clock_timestamp()-interval '24 hours' AND status<>'SKIPPED'", []);
 const capacity=Math.max(0,Math.min(limit,config.dailyLimit-used.count));
 if(!capacity)return [];
 return tx<Candidate>(`
 WITH active AS (
   SELECT o.id,o.customer_phone,o.paid_at,s.starts_at
   FROM orders o JOIN show_sessions s ON s.id=o.show_session_id
   WHERE o.payment_mode='MANUAL_TRANSFER' AND o.customer_phone IS NOT NULL AND o.customer_pii_erased_at IS NULL
     AND o.status='PAID' AND s.sales_status<>'CANCELED' AND s.starts_at>clock_timestamp()
     AND EXISTS (SELECT 1 FROM tickets t JOIN order_items i ON i.id=t.order_item_id WHERE i.order_id=o.id AND t.status='ISSUED')
 ), candidates AS (
   SELECT 'CONFIRMED:'||id::text AS event_key,id AS order_id,'CONFIRMED' AS kind,customer_phone,starts_at,paid_at AS event_at
   FROM active WHERE paid_at >= $1::timestamptz AND paid_at > clock_timestamp()-interval '48 hours'
   UNION ALL
   SELECT 'REFUNDED:'||r.id::text,o.id,'REFUNDED',o.customer_phone,s.starts_at,r.completed_at
   FROM refunds r JOIN orders o ON o.id=r.order_id JOIN show_sessions s ON s.id=o.show_session_id
   WHERE r.provider='MANUAL_TRANSFER' AND r.refund_type='SEAT' AND r.status='COMPLETED' AND o.customer_phone IS NOT NULL
     AND o.customer_pii_erased_at IS NULL AND r.completed_at >= $1::timestamptz AND r.completed_at > clock_timestamp()-interval '48 hours'
   UNION ALL
   SELECT 'REMINDER:'||id::text,id,'REMINDER',customer_phone,starts_at,starts_at
   FROM active WHERE clock_timestamp() >= $1::timestamptz
     AND (clock_timestamp() AT TIME ZONE 'Asia/Seoul')::time>=time '10:00'
     AND (starts_at AT TIME ZONE 'Asia/Seoul')::date=(clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date+1
 ), selected AS (
   SELECT c.* FROM candidates c WHERE NOT EXISTS(SELECT 1 FROM sms_deliveries d WHERE d.event_key=c.event_key)
   ORDER BY CASE WHEN kind='REMINDER' THEN 1 ELSE 0 END,event_at,event_key LIMIT $2::int
 ), claimed AS (
   INSERT INTO sms_deliveries(event_key,order_id,kind,status)
   SELECT event_key,order_id,kind,'SENDING' FROM selected ON CONFLICT(event_key) DO NOTHING RETURNING id,event_key
 )
 SELECT c.id,s.kind,s.customer_phone,s.starts_at FROM claimed c JOIN selected s USING(event_key)
 `,[config.since,capacity]);
}
export async function finishMessage(tx:SqlExecutor,id:string,result:DeliveryResult){
 await tx(`UPDATE sms_deliveries SET status=$2,provider_message_id=$3,provider_group_id=$4,failure_code=$5,updated_at=clock_timestamp()
 WHERE id=$1::uuid AND status='SENDING' RETURNING id`,[id,result.status,result.messageId??null,result.groupId??null,result.failure??null]);
}
export async function readSmsLedger(tx:SqlExecutor){
 return tx<{id:string;orderNumber:string;kind:SmsKind;status:string;failureCode:string|null;createdAt:Date}>(`SELECT d.id,o.order_number AS "orderNumber",d.kind,d.status,d.failure_code AS "failureCode",d.created_at AS "createdAt"
 FROM sms_deliveries d JOIN orders o ON o.id=d.order_id ORDER BY d.created_at DESC,d.id DESC LIMIT 100`,[]);
}
