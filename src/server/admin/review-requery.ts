import type {AdminAuthDeps} from "./session-store";
import {requireAdminInTx} from "./session-store";
import {AppError} from "../lib/errors";
import {UUID} from "./queries";
import {refundReason} from "./refund-request";
import {runTargetedPaymentRecovery,type RecoveryDeps} from "../payments/recovery";
/** System-owned automated recovery, never a browser-supplied payment fact. */
export async function requeryReviewPayment(deps:AdminAuthDeps,sessionToken:string|null,caseId:string,note:string,recovery:()=>RecoveryDeps|null){
 if(!deps.allowPasswordOnly)throw new AppError("PROVIDER_UNAVAILABLE","결제 검토 기능이 아직 연결되지 않았습니다.");
 if(!UUID.test(caseId))throw new AppError("VALIDATION_FAILED","검토 식별자가 올바르지 않습니다.");
 const reason=refundReason(note);
 const a=await deps.tx(tx=>requireAdminInTx(tx,sessionToken,"PAYMENT_REQUERY",deps.allowPasswordOnly));
 if(!a)return null;
 await deps.limitLogin(a.email);
 const target=await deps.tx(async tx=>{
   const fresh=await requireAdminInTx(tx,sessionToken,"PAYMENT_REQUERY",deps.allowPasswordOnly);
   if(!fresh||fresh.id!==a.id||fresh.sessionId!==a.sessionId)return null;
   const [row]=await tx<{payment_id:string|null;order_id:string|null;status:string;payment_status:string|null;payment_order_id:string|null}>(`SELECT r.payment_id,r.order_id,r.status,p.status AS payment_status,p.order_id AS payment_order_id
     FROM review_cases r LEFT JOIN payments p ON p.id=r.payment_id WHERE r.id=$1::uuid`,[caseId]);
   if(!row)throw new AppError("NOT_FOUND","검토 사안을 찾을 수 없습니다.");
   if(!["OPEN","IN_PROGRESS"].includes(row.status)||!row.payment_id||row.payment_status!=="UNKNOWN"||(row.order_id!==null&&row.order_id!==row.payment_order_id))
     throw new AppError("INVALID_STATE_TRANSITION","현재 검토 사안은 자동 재조회 대상이 아닙니다.");
   await tx(`INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,evidence_note,after_data)
     VALUES($1::uuid,'PAYMENT_REQUERY','REVIEW_CASE',$2::uuid,$3,'{"requested":true}'::jsonb) RETURNING id`,[a.id,caseId,reason]);
   return row.payment_id;
 });
 if(!target)return null;
 const d=recovery();
 if(!d||!d.provider)throw new AppError("PROVIDER_UNAVAILABLE","결제 검토 기능이 아직 연결되지 않았습니다.");
 return runTargetedPaymentRecovery(d,target);
}
