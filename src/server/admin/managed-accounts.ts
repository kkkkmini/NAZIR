import {AppError} from "../lib/errors";
import {isValidToken} from "../lib/cookies";
import {encryptPii} from "../lib/crypto/pii";
import {loadKeyring} from "../lib/secrets";
import {requireAdminInTx,AdminPermissionDenied,requireFreshRememberedAdmin} from "./session-store";
import {managedAccountsEnabled,MANAGED_EMAIL_PASSWORD,previewEmailOtpConfig} from "./preview-email-otp";
import {csrf,failure,limitedText,response,token,unauthorized,unavailable,type AdminRouteDeps} from "./auth-route";
import type {AccountControlLimit} from "./account-control";
import {UUID} from "./queries";
import {ADMIN_ACCOUNT_CHANGE_MS} from "./session-policy";
import {applyManagedLifecycle,parseManagedLifecycle} from "./managed-lifecycle";
const invalid=()=>new AppError("VALIDATION_FAILED","관리자 정보를 확인해 주세요.");
export function parseManagedAccount(raw:unknown){
 if(!raw||typeof raw!=="object"||Array.isArray(raw))throw invalid();
 const b=raw as Record<string,unknown>;
 if(Object.keys(b).sort().join(",")!=="active,email,id,name,phone,role")throw invalid();
 if(b.id!==null&&(typeof b.id!=="string"||!UUID.test(b.id)))throw invalid();
 if(typeof b.name!=="string"||!b.name.trim()||b.name.trim().length>100||/[\x00-\x1f\x7f]/u.test(b.name))throw invalid();
 if(typeof b.email!=="string"||b.email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email))throw invalid();
 if(typeof b.phone!=="string"||b.phone.length>20||!/^010-?\d{4}-?\d{4}$/.test(b.phone))throw invalid();
 if(b.role!=="STAFF"&&b.role!=="SUPER_ADMIN"||typeof b.active!=="boolean")throw invalid();
 return {id:b.id as string|null,name:b.name.trim(),email:b.email.toLowerCase(),phone:b.phone.replace(/-/g,"").replace(/^(\d{3})(\d{4})(\d{4})$/,"$1-$2-$3"),role:b.role,active:b.active};
}
export async function handleManagedAccount(request:Request,deps:AdminRouteDeps&AccountControlLimit):Promise<Response>{
 try{
  if(!managedAccountsEnabled(process.env)||deps.allowPasswordOnly!=="MFA_REQUIRED")return unavailable();
  csrf(request,deps);const session=token(request);if(!isValidToken(session))return unauthorized();
  if((request.headers.get("content-type")??"").split(";")[0].trim()!=="application/json")throw invalid();
  let raw:unknown;try{raw=JSON.parse(await limitedText(request));}catch{throw invalid();}
  const lifecycle=parseManagedLifecycle(raw);
  const input=lifecycle?null:parseManagedAccount(raw);
  const actor=await deps.tx(tx=>requireAdminInTx(tx,session,"READ",deps.allowPasswordOnly));
  if(!actor)return unauthorized();
  if((lifecycle||actor.id!==input?.id)&&actor.role!=="SUPER_ADMIN")throw new AdminPermissionDenied();
  await deps.limitAccountControl(actor.id);
  const phone=input?encryptPii(loadKeyring(process.env,"NAZIR_PII_ENC"),"admins.phone",input.phone):null;
  const result=await deps.tx(async tx=>{
   await tx("SELECT 1 AS locked FROM pg_advisory_xact_lock(16299122,15001)",[]);
   const a=await requireAdminInTx(tx,session,"READ",deps.allowPasswordOnly);
   if(!a||a.id!==actor.id||a.sessionId!==actor.sessionId)return null;
   if(lifecycle||a.id!==input?.id){
    if(a.role!=="SUPER_ADMIN")throw new AdminPermissionDenied();
    await requireFreshRememberedAdmin(tx,a,ADMIN_ACCOUNT_CHANGE_MS);
   }
   if(lifecycle)return applyManagedLifecycle(tx,a,lifecycle);
   if(!input)throw invalid();
   const self=input.id===a.id;
   if(!self&&a.role!=="SUPER_ADMIN")throw new AdminPermissionDenied();
   const legacy=previewEmailOtpConfig(process.env)!;
   if(!input.id){
    if(input.email.endsWith(".test")||input.email===legacy.recipient.toLowerCase()||!input.active)throw invalid();
    const [row]=await tx<{id:string}>(`INSERT INTO admins(email,name,role,is_active,password_hash,phone_encrypted) VALUES($1,$2,$3,true,$4,$5) ON CONFLICT(email) DO NOTHING RETURNING id`,[input.email,input.name,input.role,MANAGED_EMAIL_PASSWORD,phone]);
    if(!row)throw new AppError("VALIDATION_FAILED","이미 등록된 이메일입니다.");
    await tx("INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,after_data) VALUES($1::uuid,'ADMIN_CREATE','ADMIN',$2::uuid,jsonb_build_object('role',$3::text,'active',true)) RETURNING id",[a.id,row.id,input.role]);
    return {id:row.id};
   }
   const [target]=await tx<{id:string;email:string;role:string;is_active:boolean;password_hash:string}>(`SELECT id,email,role,is_active,password_hash FROM admins WHERE id=$1::uuid FOR UPDATE`,[input.id]);
   if(!target)throw new AppError("NOT_FOUND","관리자를 찾을 수 없습니다.");
   // The existing test director uses an internal account identifier; only the verified external email is shown to the operator.
   if(self&&target.email===legacy.account&&input.email===legacy.recipient.toLowerCase())input.email=target.email;
   if(input.email!==target.email&&(!self&&target.password_hash!==MANAGED_EMAIL_PASSWORD||self||input.email.endsWith(".test")||input.email===legacy.recipient.toLowerCase()))throw invalid();
   if(self&&(input.role!==target.role||input.active!==target.is_active))throw new AppError("INVALID_STATE_TRANSITION","자신의 권한과 활성 상태는 변경할 수 없습니다.");
   if(!self&&target.password_hash!==MANAGED_EMAIL_PASSWORD)throw new AppError("INVALID_STATE_TRANSITION","기존 인증 계정은 별도 관리 경로에서 변경해야 합니다.");
   if(input.email!==target.email&&(await tx("SELECT id FROM admins WHERE email=$1 AND id<>$2::uuid",[input.email,target.id])).length)throw new AppError("VALIDATION_FAILED","이미 등록된 이메일입니다.");
   const authChanged=input.email!==target.email||input.role!==target.role||input.active!==target.is_active;
   await tx(`UPDATE admins SET name=$2,email=$3,role=$4,is_active=$5,phone_encrypted=$6,
     preview_email_otp_hash=CASE WHEN $7::boolean THEN NULL ELSE preview_email_otp_hash END,
     preview_email_otp_sent_at=CASE WHEN $7::boolean THEN NULL ELSE preview_email_otp_sent_at END,updated_at=clock_timestamp() WHERE id=$1::uuid RETURNING id`,[target.id,input.name,input.email,input.role,input.active,phone,authChanged]);
   if(authChanged)await tx("UPDATE admin_sessions SET status='REVOKED',revoked_at=clock_timestamp() WHERE admin_id=$1::uuid AND status='ACTIVE' RETURNING id",[target.id]);
   await tx(`INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,before_data,after_data) VALUES($1::uuid,'ADMIN_UPDATE','ADMIN',$2::uuid,jsonb_build_object('role',$3::text,'active',$4::boolean),jsonb_build_object('role',$5::text,'active',$6::boolean,'profileChanged',true,'authChanged',$7::boolean)) RETURNING id`,[a.id,target.id,target.role,target.is_active,input.role,input.active,authChanged]);
   return {id:target.id};
  });
  return result?response(result,200):unauthorized();
 }catch(e){return failure(e);}
}
