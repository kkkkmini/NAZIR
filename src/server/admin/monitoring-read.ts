import type {SqlExecutor} from "../db/sql";
import {AppError} from "../lib/errors";
/** Bounded, masked operator view. Alert intent is not delivery confirmation. */
export async function readMonitoring(tx:SqlExecutor,limit:number){
 if(!Number.isInteger(limit)||limit<1||limit>100)throw new AppError("VALIDATION_FAILED","조회 범위가 올바르지 않습니다.");
 const alerts=await tx(`SELECT a.id,a.code,a.severity,a.created_at AS "createdAt",coalesce(d.status,'PENDING') AS "deliveryState" FROM operational_alerts a LEFT JOIN operational_alert_deliveries d ON d.alert_id=a.id ORDER BY a.created_at DESC,a.id DESC LIMIT $1::int`,[limit]);
 const jobs=await tx('SELECT DISTINCT ON(job_name) job_name AS job,started_at AS "startedAt",finished_at AS "finishedAt",outcome FROM internal_job_runs ORDER BY job_name,started_at DESC,id DESC',[]);
 const reports=await tx('SELECT id,report_from AS "from",report_to AS "to",report_entries AS "reportEntries",matched_ledger_rows AS "matchedLedgerRows",created_at AS "createdAt" FROM pg_reconciliation_runs ORDER BY created_at DESC,id DESC LIMIT $1::int',[limit]);
 return {alerts,jobs,reports,deliveryStatus:"NOT_CONNECTED" as const};
}
