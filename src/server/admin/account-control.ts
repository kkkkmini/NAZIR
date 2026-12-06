import {AppError} from "../lib/errors";
import {requireAdminInTx,type AdminAuthDeps} from "./session-store";
import {UUID} from "./queries";
const reasons=["STAFF_DEPARTURE","SECURITY_INCIDENT","ACCESS_REVIEW"] as const;
type Reason=typeof reasons[number];
type Action="DEACTIVATE"|"REVOKE_SESSIONS";
export function parseAccountControl(value:unknown):{action:Action;reason:Reason}{
 const invalid=()=>new AppError("VALIDATION_FAILED","계정 관리 요청이 올바르지 않습니다.");
 if(!value||typeof value!=="object"||Array.isArray(value)||Object.keys(value).length!==2)throw invalid();
 const {action,reason}=value as Record<string,unknown>;
 if(action!=="DEACTIVATE"&&action!=="REVOKE_SESSIONS"||!reasons.includes(reason as Reason))throw invalid();
 return {action,reason:reason as Reason};
}
/** Disable an account or revoke all its sessions, never reset MFA or issue a credential.
 * Every cross-account management mutation takes the same transaction advisory lock
 * before acquiring administrator locks; ordinary auth only locks a single account.
 */
export interface AccountControlLimit {
 limitAccountControl: (adminId: string) => Promise<void>;
}

export async function controlAdminAccount(deps:AdminAuthDeps & AccountControlLimit,sessionToken:string|null,id:string,value:unknown){
 if(!UUID.test(id))throw new AppError("VALIDATION_FAILED","계정 식별자가 올바르지 않습니다.");
 id=id.toLowerCase();
 const {action,reason}=parseAccountControl(value);
 // Establish an authenticated, MFA-verified actor before the management serialization lock.
 const actor=await deps.tx(tx=>requireAdminInTx(tx,sessionToken,"ADMIN_MANAGE",deps.allowPasswordOnly,true));
 if(!actor)return null;
 await deps.limitAccountControl(actor.id);
 return deps.tx(async tx=>{
  await tx("SELECT 1 AS locked FROM pg_advisory_xact_lock(16299122,15001)",[]);
  const a=await requireAdminInTx(tx,sessionToken,"ADMIN_MANAGE",deps.allowPasswordOnly,true);
  if(!a||a.id!==actor.id||a.sessionId!==actor.sessionId)return null;
  if(id===a.id)throw new AppError("INVALID_STATE_TRANSITION","자신의 계정을 이 경로에서 변경할 수 없습니다.");
  const [target]=await tx<{id:string;role:string;is_active:boolean}>("SELECT id,role,is_active FROM admins WHERE id=$1::uuid FOR UPDATE",[id]);
  if(!target)throw new AppError("NOT_FOUND","관리자 계정을 찾을 수 없습니다.");
  let changed=false;
  if(action==="DEACTIVATE"&&target.is_active){
    // Actor is an active, MFA-verified SUPER_ADMIN under lock, so at least one such account survives.
    const rows=await tx("UPDATE admins SET is_active=false,updated_at=clock_timestamp() WHERE id=$1::uuid AND is_active RETURNING id",[id]);
    if(rows.length!==1)throw new Error("ADMIN_DEACTIVATION_LOST");
    changed=true;
  }
  const revoked=await tx<{id:string}>("UPDATE admin_sessions SET status='REVOKED',revoked_at=clock_timestamp() WHERE admin_id=$1::uuid AND status='ACTIVE' RETURNING id",[id]);
  changed=changed||revoked.length>0;
  if(changed)await tx("INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,before_data,after_data,evidence_note) VALUES($1::uuid,$2,'ADMIN',$3::uuid,jsonb_build_object('active',$4::boolean),jsonb_build_object('active',$5::boolean,'revokedSessions',$6::int),$7) RETURNING id",[a.id,action==="DEACTIVATE"?"ADMIN_DEACTIVATE":"ADMIN_REVOKE_SESSIONS",id,target.is_active,action==="DEACTIVATE"?false:target.is_active,revoked.length,reason]);
  return {id,active:action==="DEACTIVATE"?false:target.is_active,revokedSessions:revoked.length,changed};
 });
}
