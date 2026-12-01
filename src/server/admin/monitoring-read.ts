import type {SqlExecutor} from "../db/sql";
import {AppError} from "../lib/errors";
/** Bounded, masked operator view. Alert intent is not delivery confirmation. */
export async function readMonitoring(tx:SqlExecutor,limit:number){
 if(!Number.isInteger(limit)||limit<1||limit>100)throw new AppError("VALIDATION_FAILED","조회 범위가 올바르지 않습니다.");
 const alerts=await tx('SELECT id,code,severity,created_at AS "createdAt" FROM operational_alerts ORDER BY created_at DESC,id DESC LIMIT $1::int',[limit]);
 const jobs=await tx('SELECT DISTINCT ON(job_name) job_name AS job,started_at AS "startedAt",finished_at AS "finishedAt",outcome FROM internal_job_runs ORDER BY job_name,started_at DESC,id DESC',[]);
 return {alerts,jobs,deliveryStatus:"NOT_CONNECTED" as const};
}
