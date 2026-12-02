import {randomUUID} from "node:crypto";
import type {SqlExecutor} from "../db/sql";
import type {AlertCode} from "./monitoring";
export interface AlertMessage {id:string;code:AlertCode;severity:"WARN"|"CRITICAL";createdAt:string;}
export interface AlertPort {
 /** Receiver MUST deduplicate this stable idempotency key, including ambiguous timeouts. */
 send(message:AlertMessage,idempotencyKey:string,signal:AbortSignal):Promise<{acknowledgedId:string}>;
}
export interface AlertPolicy {maxAttempts:number;leaseMs:number;retryMs:number;batchSize:number;activeSince:string;}
type Claim=AlertMessage&{token:string;attempt:number;exhausted:boolean};
const validInt=(v:number,min:number,max:number)=>Number.isInteger(v)&&v>=min&&v<=max;
function validate(p:AlertPolicy){
 if(!validInt(p.maxAttempts,1,10)||!validInt(p.leaseMs,1000,120000)||!validInt(p.retryMs,1000,1800000)||!validInt(p.batchSize,1,20)||!Number.isFinite(Date.parse(p.activeSince))||new Date(p.activeSince).toISOString()!==p.activeSince)throw new Error("ALERT_POLICY_INVALID");
}
export async function enqueueAlerts(sql:SqlExecutor,p:AlertPolicy){
 validate(p);
 return (await sql(`INSERT INTO operational_alert_deliveries(alert_id)
 SELECT a.id FROM operational_alerts a WHERE a.created_at >= $1::timestamptz
 AND NOT EXISTS(SELECT 1 FROM operational_alert_deliveries d WHERE d.alert_id=a.id)
 ORDER BY CASE a.severity WHEN 'CRITICAL' THEN 0 ELSE 1 END,a.created_at,a.id LIMIT $2::int
 ON CONFLICT(alert_id) DO NOTHING RETURNING alert_id`,[p.activeSince,p.batchSize])).length;
}
export async function claimAlert(sql:SqlExecutor,p:AlertPolicy):Promise<Claim|null>{
 validate(p);const token=randomUUID();
 const [r]=await sql<{id:string;code:AlertCode;severity:AlertMessage["severity"];created_at:Date;attempt:number;exhausted:boolean}>(`WITH candidate AS (
 SELECT d.alert_id,d.attempt_count >= $3::int AS exhausted FROM operational_alert_deliveries d JOIN operational_alerts a ON a.id=d.alert_id
 WHERE a.created_at >= $4::timestamptz AND ((d.status='PENDING') OR (d.status='RETRY' AND d.next_attempt_at<=clock_timestamp())
 OR (d.status='PROCESSING' AND d.locked_until<=clock_timestamp()))
 ORDER BY CASE a.severity WHEN 'CRITICAL' THEN 0 ELSE 1 END,a.created_at,a.id LIMIT 1 FOR UPDATE OF d SKIP LOCKED
 ), claimed AS (
 UPDATE operational_alert_deliveries d SET status='PROCESSING',lease_token=$1::uuid,locked_until=clock_timestamp()+$2::int*interval '1 millisecond',next_attempt_at=NULL,
 attempt_count=d.attempt_count+CASE WHEN c.exhausted THEN 0 ELSE 1 END,updated_at=clock_timestamp()
 FROM candidate c WHERE d.alert_id=c.alert_id RETURNING d.alert_id,d.attempt_count,c.exhausted)
 SELECT a.id,a.code,a.severity,a.created_at,c.attempt_count AS attempt,c.exhausted FROM claimed c JOIN operational_alerts a ON a.id=c.alert_id`,[token,p.leaseMs,p.maxAttempts,p.activeSince]);
 return r?{id:r.id,code:r.code,severity:r.severity,createdAt:new Date(r.created_at).toISOString(),token,attempt:r.attempt,exhausted:r.exhausted}:null;
}
export async function finishAlert(sql:SqlExecutor,c:Claim,outcome:"SENT"|"RETRY"|"DEAD",retryMs:number){
 if(!["SENT","RETRY","DEAD"].includes(outcome)||!validInt(retryMs,1000,1800000))throw new Error("ALERT_OUTCOME_INVALID");
 return (await sql(`UPDATE operational_alert_deliveries SET status=$3::varchar,lease_token=NULL,locked_until=NULL,
 next_attempt_at=CASE WHEN $3::varchar='RETRY' THEN clock_timestamp()+$4::int*interval '1 millisecond' ELSE NULL END,
 delivered_at=CASE WHEN $3::varchar='SENT' THEN clock_timestamp() ELSE NULL END,updated_at=clock_timestamp()
 WHERE alert_id=$1::uuid AND status='PROCESSING' AND lease_token=$2::uuid AND locked_until>clock_timestamp() RETURNING alert_id`,[c.id,c.token,outcome,retryMs])).length===1;
}

async function sendBeforeLeaseExpires(port: AlertPort, message: AlertMessage, leaseMs: number) {
 const controller = new AbortController();
 let timer: ReturnType<typeof setTimeout> | undefined;
 const deadline = new Promise<never>((_, reject) => {
  timer = setTimeout(() => {
   const error = new Error("ALERT_DELIVERY_TIMEOUT");
   reject(error);
   controller.abort(error);
  }, Math.floor(leaseMs / 2));
 });
 try {
  const ack = await Promise.race([
   deadline,
   port.send(message, "nazir-alert:" + message.id, controller.signal),
  ]);
  if (ack.acknowledgedId !== message.id) throw new Error("ALERT_ACK_MISMATCH");
 } finally {
  clearTimeout(timer);
 }
}

/** Test/injected delivery only. No live app or scheduler binding. Database failures propagate;
 * provider failure never becomes a successful delivery. No raw provider errors are recorded. */
export async function runAlertDelivery(sql:SqlExecutor,port:AlertPort,p:AlertPolicy){
 validate(p);
 const summary={enqueued:await enqueueAlerts(sql,p),claimed:0,sent:0,retry:0,dead:0,lostLease:0};
 while(summary.claimed<p.batchSize){
  const c=await claimAlert(sql,p);if(!c)break;summary.claimed++;
  let result:"SENT"|"RETRY"|"DEAD"="DEAD";
  if(!c.exhausted){
   try{await sendBeforeLeaseExpires(port,{id:c.id,code:c.code,severity:c.severity,createdAt:c.createdAt},p.leaseMs);
     result="SENT";
   }catch{result=c.attempt>=p.maxAttempts?"DEAD":"RETRY";}
  }
  if(!await finishAlert(sql,c,result,p.retryMs))summary.lostLease++;
  else if(result==="SENT")summary.sent++;else if(result==="RETRY")summary.retry++;else summary.dead++;
 }
 return summary;
}
