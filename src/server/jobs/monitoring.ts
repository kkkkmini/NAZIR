import type {SqlExecutor} from "../db/sql";
export const JOBS=["expire-orders","recover-payments","deliver-outbox","check-consistency"] as const;
export type JobName=typeof JOBS[number];
export type AlertCode="PAYMENT_UNKNOWN_10M"|"PAYMENT_UNKNOWN_IMMINENT"|"REVIEW_CRITICAL"|"OUTBOX_DEAD"|"JOB_UNHEALTHY"|"PG_RECONCILIATION_MISMATCH";
const thresholds:Record<JobName,number>={"expire-orders":180,"recover-payments":180,"deliver-outbox":180,"check-consistency":3900};
/** Record an immutable notification intent once per UNKNOWN episode and escalation.
 * Immediate imminent alert subsumes 10-minute alert; later imminent escalation gets its own intent.
 * Lock only the payment row with SKIP LOCKED; no wait on payment settlement and no domain mutation.
 */
export async function queueUnknownAlerts(sql:SqlExecutor,batchSize:number):Promise<number>{
  if(!Number.isInteger(batchSize)||batchSize<1||batchSize>100)throw new Error("INVALID_ALERT_BATCH");
  const [r]=await sql<{created:number}>(`WITH eligible AS (
    SELECT p.id,p.unknown_since,CASE WHEN ss.starts_at<=statement_timestamp()+interval '24 hours'
      THEN 'PAYMENT_UNKNOWN_IMMINENT' ELSE 'PAYMENT_UNKNOWN_10M' END AS code,
      'payment:'||p.id::text||':'||extract(epoch FROM p.unknown_since)::text AS dedupe_key
    FROM payments p JOIN orders o ON o.id=p.order_id JOIN show_sessions ss ON ss.id=o.show_session_id
    WHERE p.status='UNKNOWN' AND p.unknown_since IS NOT NULL
      AND (p.unknown_since<=statement_timestamp()-interval '10 minutes' OR ss.starts_at<=statement_timestamp()+interval '24 hours')
  ), candidates AS (
    SELECT e.code,e.dedupe_key FROM eligible e JOIN payments p ON p.id=e.id
    WHERE p.status='UNKNOWN' AND p.unknown_since=e.unknown_since
      AND NOT EXISTS(SELECT 1 FROM operational_alerts a WHERE a.dedupe_key=e.dedupe_key AND (a.code=e.code OR a.code='PAYMENT_UNKNOWN_IMMINENT'))
    ORDER BY e.unknown_since,e.id LIMIT $1::int FOR UPDATE OF p SKIP LOCKED
  ), inserted AS (
    INSERT INTO operational_alerts(code,dedupe_key,severity)
      SELECT code,dedupe_key,'CRITICAL' FROM candidates
      ON CONFLICT(code,dedupe_key) DO NOTHING RETURNING id
  ) SELECT count(*)::int AS created FROM inserted`,[batchSize]);
  return r.created;
}
/** No provider message, review detail or customer identifiers are copied. One intent per review case. */
export async function queueReviewAlerts(sql:SqlExecutor,batchSize:number):Promise<number>{
  if(!Number.isInteger(batchSize)||batchSize<1||batchSize>100)throw new Error("INVALID_ALERT_BATCH");
  const [r]=await sql<{created:number}>(`WITH candidates AS (
    SELECT r.id,CASE WHEN r.case_type='OUTBOX_DEAD' THEN 'OUTBOX_DEAD' ELSE 'REVIEW_CRITICAL' END AS code,
      CASE WHEN r.case_type='OUTBOX_DEAD' THEN 'WARN' ELSE 'CRITICAL' END AS severity
    FROM review_cases r WHERE r.status IN ('OPEN','IN_PROGRESS') AND (r.severity='CRITICAL' OR r.case_type='OUTBOX_DEAD')
      AND NOT EXISTS (SELECT 1 FROM operational_alerts a WHERE a.dedupe_key='review:'||r.id::text AND a.code IN ('REVIEW_CRITICAL','OUTBOX_DEAD'))
    ORDER BY r.created_at,r.id LIMIT $1::int FOR UPDATE OF r SKIP LOCKED
  ), inserted AS (INSERT INTO operational_alerts(code,dedupe_key,severity)
    SELECT code,'review:'||id::text,severity FROM candidates ON CONFLICT(code,dedupe_key) DO NOTHING RETURNING id)
    SELECT count(*)::int AS created FROM inserted`,[batchSize]);
  return r.created;
}
export async function startJobRun(sql:SqlExecutor,job:JobName):Promise<string>{
  if(!JOBS.includes(job))throw new Error("INVALID_JOB_NAME");
  const [r]=await sql<{id:string}>(`INSERT INTO internal_job_runs(job_name) VALUES($1) RETURNING id`,[job]);
  return r.id;
}
export async function finishJobRun(sql:SqlExecutor,id:string,outcome:"SUCCESS"|"FAILED"):Promise<boolean>{
  const rows=await sql<{id:string}>(`UPDATE internal_job_runs SET finished_at=clock_timestamp(),outcome=$2
    WHERE id=$1::uuid AND finished_at IS NULL RETURNING id`,[id,outcome]);
  return rows.length===1;
}
export interface JobHealth {job:JobName;missing:boolean;failed:boolean;alertCreated:boolean;}
/** Only explicitly enabled jobs with a known activation timestamp are monitored.
 * One alert per outage (last successful invocation ID or activation timestamp).
 * Success of a newer invocation suppresses stale failures from older overlapping runs.
 */
export async function inspectJobHealth(sql:SqlExecutor,job:JobName,activeSince:Date):Promise<JobHealth>{
  if(!JOBS.includes(job)||!Number.isFinite(activeSince.getTime()))throw new Error("INVALID_MONITOR_CONFIG");
  const [r]=await sql<{missing:boolean;failed:boolean;created:boolean}>(`WITH ok AS (
    SELECT id,started_at,finished_at FROM internal_job_runs WHERE job_name=$1 AND outcome='SUCCESS' AND started_at >= $2::timestamptz
    ORDER BY started_at DESC,id DESC LIMIT 1
  ), health AS (
    SELECT statement_timestamp()>= $2::timestamptz AS active,
      statement_timestamp()-coalesce((SELECT finished_at FROM ok),$2::timestamptz)>=$3::int*interval '1 second' AS missing,
      EXISTS(SELECT 1 FROM internal_job_runs WHERE job_name=$1 AND outcome='FAILED' AND started_at >= $2::timestamptz
        AND started_at>coalesce((SELECT started_at FROM ok),'-infinity'::timestamptz)) AS failed,
      'job:'||$1::text||':'||coalesce((SELECT id::text FROM ok),extract(epoch FROM $2::timestamptz)::text) AS dedupe_key
  ), inserted AS (
    INSERT INTO operational_alerts(code,dedupe_key,severity)
      SELECT 'JOB_UNHEALTHY',dedupe_key,CASE WHEN $1 IN ('expire-orders','recover-payments') THEN 'CRITICAL' ELSE 'WARN' END
      FROM health WHERE active AND (missing OR failed) ON CONFLICT(code,dedupe_key) DO NOTHING RETURNING id
  ) SELECT active AND missing AS missing,active AND failed AS failed,EXISTS(SELECT 1 FROM inserted) AS created FROM health`,[job,activeSince.toISOString(),thresholds[job]]);
  return {job,missing:r.missing,failed:r.failed,alertCreated:r.created};
}
