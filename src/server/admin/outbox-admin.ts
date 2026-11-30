import type { SqlExecutor } from "../db/sql";
import { AppError } from "../lib/errors";
import { UUID } from "./queries";
import { refundReason } from "./refund-request";
/** No payloads, payment identifiers or raw errors leave this read model. */
export async function listDeadOutbox(tx:SqlExecutor,limit:number){
  if(!Number.isInteger(limit)||limit<1||limit>100)throw new AppError("VALIDATION_FAILED","조회 범위가 올바르지 않습니다.");
  return tx(`SELECT id,aggregate_id AS "orderId",event_type AS "eventType",aggregate_version::text AS version,attempt_count AS "attemptCount",CASE WHEN last_error IN ('INVALID_OUTBOX_EVENT','MIRROR_WRITE_FAILED','LEASE_ATTEMPTS_EXHAUSTED') THEN last_error ELSE NULL END AS "failureCode",updated_at AS "updatedAt" FROM outbox_events WHERE aggregate_type='ORDER' AND status='DEAD' ORDER BY updated_at,id LIMIT $1::int`,[limit]);
}
/** Caller authorizes OUTBOX_RETRY in the same transaction. Preserve prior cycle in immutable audit;
 * never alter event body/version, bypass predecessors or clear review on mere requeue.
 */
export async function requeueDeadOutbox(tx:SqlExecutor,id:string,adminId:string,reason:string){
  if(!UUID.test(id))throw new AppError("VALIDATION_FAILED","이벤트 식별자가 올바르지 않습니다.");
  const note=refundReason(reason);
  const [e]=await tx<{status:string;attempt_count:number;last_error:string|null}>(`SELECT status,attempt_count,last_error FROM outbox_events WHERE id=$1::uuid AND aggregate_type='ORDER' FOR UPDATE`,[id]);
  if(!e)throw new AppError("NOT_FOUND","이벤트를 찾을 수 없습니다.");
  if(e.status!=="DEAD"||!["MIRROR_WRITE_FAILED","LEASE_ATTEMPTS_EXHAUSTED"].includes(e.last_error??""))throw new AppError("INVALID_STATE_TRANSITION","재처리할 수 없는 이벤트입니다.");
  const rows=await tx(`UPDATE outbox_events SET status='PENDING',attempt_count=0,next_retry_at=NULL,locked_by=NULL,locked_until=NULL,last_error=NULL,updated_at=clock_timestamp() WHERE id=$1::uuid AND status='DEAD' RETURNING id`,[id]);
  if(rows.length!==1)throw new Error("OUTBOX_REQUEUE_CONFLICT");
  await tx(`INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,before_data,after_data,evidence_note) VALUES ($1::uuid,'OUTBOX_RETRY','OUTBOX_EVENT',$2::uuid,jsonb_build_object('status','DEAD','attemptCount',$3::int,'failureCode',$4::text),'{"status":"PENDING","attemptCount":0}'::jsonb,$5) RETURNING id`,[adminId,id,e.attempt_count,e.last_error,note]);
  return {id,status:"PENDING" as const};
}
