import type {SqlExecutor} from "../db/sql";
import {AppError} from "../lib/errors";
import {UUID} from "../payments/tx-common";
/** Pause/resume new manual booking starts only, not existing holds, paid tickets or reports.
 * Operator must be authorized in the same transaction, in isolated rehearsal. */
export async function setManualTestSales(tx:SqlExecutor,adminId:string,sessionId:string,target:"PAUSED"|"ON_SALE"){
 if(!UUID.test(sessionId)||!["PAUSED","ON_SALE"].includes(target))throw new AppError("VALIDATION_FAILED","회차 및 판매 상태를 확인하세요.");
 const [row]=await tx<{sales_status:string;show_status:string}>(`SELECT ss.sales_status,sh.status AS show_status FROM show_sessions ss JOIN shows sh ON sh.id=ss.show_id WHERE ss.id=$1::uuid FOR UPDATE OF ss`,[sessionId]);
 if(!row)throw new AppError("NOT_FOUND","공연 회차를 찾을 수 없습니다.");
 if(!["PAUSED","ON_SALE"].includes(row.sales_status)||row.show_status!=="PUBLISHED")throw new AppError("INVALID_STATE_TRANSITION","종료·취소·비공개 회차는 판매를 변경할 수 없습니다.");
 if(target==="ON_SALE"){
 const [allowed]=await tx<{ok:boolean}>(`SELECT (sh.status='PUBLISHED' AND (sh.sales_closes_at IS NULL OR sh.sales_closes_at>clock_timestamp()) AND ss.starts_at>clock_timestamp()+interval '30 minutes') AS ok FROM show_sessions ss JOIN shows sh ON sh.id=ss.show_id WHERE ss.id=$1::uuid`,[sessionId]);
 if(!allowed?.ok)throw new AppError("INVALID_STATE_TRANSITION","판매 종료 시각이 지난 회차입니다.");
 }
 if(row.sales_status===target)return {sessionId,salesStatus:target,changed:false};
 const [changed]=await tx(`UPDATE show_sessions SET sales_status=$2,updated_at=clock_timestamp() WHERE id=$1::uuid AND sales_status=$3 RETURNING id`,[sessionId,target,row.sales_status]);
 if(!changed)throw new AppError("INVALID_STATE_TRANSITION","판매 상태가 변경되었습니다. 다시 조회하세요.");
 await tx(`INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,before_data,after_data) VALUES($1::uuid,'MANUAL_SALES_CONTROL','SHOW_SESSION',$2::uuid,jsonb_build_object('status',$3::text),jsonb_build_object('status',$4::text)) RETURNING id`,[adminId,sessionId,row.sales_status,target]);
 return {sessionId,salesStatus:target,changed:true};
}
