/** Explicit review action dispatch. No financial state transition without the Step 6 recovery contract. */
import type { SqlExecutor } from '../db/sql';
import { AppError } from '../lib/errors';
import { UUID } from './queries';
import { refundReason } from './refund-request';
export const REVIEW_ACTIONS=['REQUERY','FULFILL_AFTER_VERIFICATION','RELEASE_SEATS','CREATE_EXCESS_REFUND_REQUEST','RESOLVE_AS_FAILED_WITH_EVIDENCE','RESOLVE_AS_APPROVED_WITH_EVIDENCE','LINK_UNRECORDED_REFUND','ACKNOWLEDGE'] as const;
export type ReviewAction=typeof REVIEW_ACTIONS[number];
export function reviewCapability(action:ReviewAction){return action==='FULFILL_AFTER_VERIFICATION'||action.endsWith('_WITH_EVIDENCE')?'REVIEW_WITH_EVIDENCE':'REVIEW_GENERAL';}
export function parseReviewAction(value:unknown):{action:ReviewAction;note:string;evidence?:string}{
  const invalid=()=>new AppError('VALIDATION_FAILED','검토 요청 형식이 올바르지 않습니다.');
  if(!value||typeof value!=='object'||Array.isArray(value))throw invalid();
  const v=value as Record<string,unknown>;
  if(Object.keys(v).some(k=>!['action','note','evidence'].includes(k))||typeof v.action!=='string'||!REVIEW_ACTIONS.includes(v.action as ReviewAction))throw invalid();
  const action=v.action as ReviewAction,note=refundReason(v.note);
  const evidence=v.evidence===undefined?undefined:refundReason(v.evidence);
  if(action.endsWith('_WITH_EVIDENCE')&&!evidence)throw invalid();
  return {action,note,...(evidence===undefined?{}:{evidence})};
}
export async function acknowledgeReview(tx:SqlExecutor,id:string,adminId:string,note:string){
  if(!UUID.test(id))throw new AppError('VALIDATION_FAILED','검토 식별자가 올바르지 않습니다.');
  const [row]=await tx<{severity:string;status:string;resolution_action:string|null}>(`SELECT severity,status,resolution_action FROM review_cases WHERE id=$1::uuid FOR UPDATE`,[id]);
  if(!row)throw new AppError('NOT_FOUND','검토 사안을 찾을 수 없습니다.');
  if(row.severity!=='INFO')throw new AppError('INVALID_STATE_TRANSITION','정보성 사안만 확인 종료할 수 있습니다.');
  if(row.status==='RESOLVED'&&row.resolution_action==='ACKNOWLEDGE')return {id,status:'RESOLVED',changed:false};
  if(row.status!=='OPEN'&&row.status!=='IN_PROGRESS')throw new AppError('INVALID_STATE_TRANSITION','이미 종료된 사안입니다.');
  const reason=refundReason(note);
  await tx(`UPDATE review_cases SET status='RESOLVED',resolution_action='ACKNOWLEDGE',resolution_note=$2,resolved_by_admin_id=$3::uuid,resolved_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1::uuid RETURNING id`,[id,reason,adminId]);
  await tx(`INSERT INTO admin_audit_logs (admin_id,action,target_type,target_id,before_data,after_data,evidence_note) VALUES ($1::uuid,'ACKNOWLEDGE','REVIEW_CASE',$2::uuid,jsonb_build_object('status',$3::text),jsonb_build_object('status','RESOLVED'),$4) RETURNING id`,[adminId,id,row.status,reason]);
  return {id,status:'RESOLVED',changed:true};
}
