import {AppError} from "../lib/errors";
import type {SqlExecutor} from "../db/sql";
import {AdminPermissionDenied} from "./session-store";
import {MANAGED_EMAIL_PASSWORD} from "./preview-email-otp";
import {UUID} from "./queries";
export const DELETED_MANAGED_PASSWORD="!deleted-managed-email-v1";
export const DELETED_EMAIL_PREFIX="deleted-managed+";
export type ManagedLifecycle={id:string;action:"DEACTIVATE"|"ACTIVATE"|"DELETE"};
export function parseManagedLifecycle(raw:unknown):ManagedLifecycle|null{
 if(!raw||typeof raw!=="object"||Array.isArray(raw)||!("action" in raw))return null;
 const b=raw as Record<string,unknown>;
 if(Object.keys(b).sort().join(",")!=="action,id"||typeof b.id!=="string"||!UUID.test(b.id)||(b.action!=="DEACTIVATE"&&b.action!=="ACTIVATE"&&b.action!=="DELETE"))throw new AppError("VALIDATION_FAILED","계정 관리 요청이 올바르지 않습니다.");
 return {id:b.id.toLowerCase(),action:b.action};
}
/** Called only inside the existing account-control advisory lock and authenticated transaction.
 * Retain the old administrator ID/name for audit and foreign keys. Free the email for a new,
 * independent registration, never restore historical authorization or identity. */
export async function applyManagedLifecycle(tx:SqlExecutor,actor:{id:string;role:string},input:ManagedLifecycle){
 if(actor.role!=="SUPER_ADMIN")throw new AdminPermissionDenied();
 if(actor.id===input.id)throw new AppError("INVALID_STATE_TRANSITION","자신의 계정은 변경할 수 없습니다.");
 const [target]=await tx<{id:string;role:string;is_active:boolean;password_hash:string}>("SELECT id,role,is_active,password_hash FROM admins WHERE id=$1::uuid FOR UPDATE",[input.id]);
 if(!target)throw new AppError("NOT_FOUND","관리자 계정을 찾을 수 없습니다.");
 if(target.password_hash===DELETED_MANAGED_PASSWORD&&input.action==="DELETE")return {id:target.id,active:false,deleted:true};
 if(target.password_hash!==MANAGED_EMAIL_PASSWORD)throw new AppError("INVALID_STATE_TRANSITION","이 계정은 이 경로에서 변경할 수 없습니다.");
 // The actor is an active super-admin under the same lock and cannot target itself.
 // Forbid all changes to the legacy login account (not a managed-email account).
 const deleted=input.action==="DELETE",active=input.action==="ACTIVATE";
 if(!deleted&&target.is_active===active)return {id:target.id,active,deleted:false};
 if(deleted){
  await tx("UPDATE admins SET email=$2,password_hash=$3,is_active=false,phone_encrypted=NULL,preview_email_otp_hash=NULL,preview_email_otp_sent_at=NULL,updated_at=clock_timestamp() WHERE id=$1::uuid RETURNING id",[target.id,DELETED_EMAIL_PREFIX+target.id+"@accounts.test",DELETED_MANAGED_PASSWORD]);
 }else{
  await tx("UPDATE admins SET is_active=$2,preview_email_otp_hash=NULL,preview_email_otp_sent_at=NULL,updated_at=clock_timestamp() WHERE id=$1::uuid RETURNING id",[target.id,active]);
 }
 const revoked=await tx("UPDATE admin_sessions SET status='REVOKED',revoked_at=clock_timestamp() WHERE admin_id=$1::uuid AND status='ACTIVE' RETURNING id",[target.id]);
 const action=deleted?"ADMIN_DELETE":active?"ADMIN_ACTIVATE":"ADMIN_DEACTIVATE";
 await tx("INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,before_data,after_data) VALUES($1::uuid,$2,'ADMIN',$3::uuid,jsonb_build_object('active',$4::boolean),jsonb_build_object('active',$5::boolean,'deleted',$6::boolean,'revokedSessions',$7::int)) RETURNING id",[actor.id,action,target.id,target.is_active,active,deleted,revoked.length]);
 return {id:target.id,active,deleted};
}
