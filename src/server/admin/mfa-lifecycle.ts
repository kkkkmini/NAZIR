/** Internal local/test enrollment and rotation. Not a recovery or HTTP API.
 * The caller must supply a newly generated secret via a protected enrollment ceremony.
 * A successful change consumes the new code and revokes all existing sessions atomically.
 */
import type { AdminAuthDeps } from './session-store';
import { requireAdminInTx } from './session-store';
import { verifyAdminPassword } from './credentials';
import { decryptMfaSecret,encryptMfaSecret } from './mfa-secret';
import { consumeAdminTotp } from './mfa-counter';
import { verifyTotp } from './totp';
import { auditAdminAuth } from './audit';

interface Account {password_hash:string;mfa_secret_encrypted:string|null}
export async function enrollOrRotateAdminMfa(deps:AdminAuthDeps,sessionToken:string|null,input:{password:string;newSecret:Buffer;newCode:string;currentCode?:string;challengeExpiresAt?:number;expectedSessionId?:string}):Promise<boolean>{
  if(!deps.allowPasswordOnly||!deps.mfaKey||deps.mfaKey.length!==32||input.newSecret.length!==20)return false;
  const key=deps.mfaKey;
  const before=await deps.tx(async tx=>{
    const admin=await requireAdminInTx(tx,sessionToken,'READ',deps.allowPasswordOnly);
    if(!admin)return null;
    const [account]=await tx<Account>('SELECT password_hash,mfa_secret_encrypted FROM admins WHERE id=$1::uuid',[admin.id]);
    return account?{admin,account}:null;
  });
  if(!before||input.expectedSessionId!==undefined&&before.admin.sessionId!==input.expectedSessionId)return false;
  await deps.limitLogin(before.admin.email);
  await deps.limitMfa?.(before.admin.email);
  if(!await verifyAdminPassword(input.password,before.account.password_hash))return false;
  return deps.tx(async tx=>{
    const admin=await requireAdminInTx(tx,sessionToken,'READ',deps.allowPasswordOnly);
    if(!admin||admin.id!==before.admin.id||admin.sessionId!==before.admin.sessionId)return false;
    const [account]=await tx<Account>('SELECT password_hash,mfa_secret_encrypted FROM admins WHERE id=$1::uuid FOR UPDATE',[admin.id]);
    if(!account||account.password_hash!==before.account.password_hash||account.mfa_secret_encrypted!==before.account.mfa_secret_encrypted)return false;
    const [clock]=await tx<{ms:unknown}>('SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS ms',[]);
    const now=Number(clock?.ms);
    if(input.challengeExpiresAt!==undefined&&(!Number.isSafeInteger(input.challengeExpiresAt)||now>=input.challengeExpiresAt))return false;
    const counter=verifyTotp(input.newSecret,input.newCode,now,null);
    if(counter===null)return false;
    const rotating=account.mfa_secret_encrypted!==null;
    if(account.mfa_secret_encrypted!==null){
      let old:Buffer;
      try{old=decryptMfaSecret(key,admin.id,account.mfa_secret_encrypted);}catch{return false;}
      const same=old.equals(input.newSecret);old.fill(0);
      if(same||!await consumeAdminTotp(tx,admin.id,key,input.currentCode,now))return false;
    }else if(input.currentCode!==undefined)return false;
    const envelope=encryptMfaSecret(key,admin.id,input.newSecret);
    const updated=await tx('UPDATE admins SET mfa_secret_encrypted=$2,mfa_last_counter=$3::bigint,updated_at=clock_timestamp() WHERE id=$1::uuid RETURNING id',[admin.id,envelope,String(counter)]);
    if(updated.length!==1)throw new Error('MFA lifecycle update lost under lock');
    const revoked=await tx<{id:string}>("UPDATE admin_sessions SET status='REVOKED',revoked_at=clock_timestamp() WHERE admin_id=$1::uuid AND status='ACTIVE' RETURNING id",[admin.id]);
    for(const s of revoked)await auditAdminAuth(tx,admin.id,s.id,'ADMIN_LOGOUT');
    await tx("INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,before_data,after_data) VALUES($1::uuid,$2,'ADMIN',$1::uuid,jsonb_build_object('enrolled',$3::boolean),jsonb_build_object('enrolled',true,'revokedSessions',$4::int)) RETURNING id",[admin.id,rotating?'ADMIN_MFA_ROTATE':'ADMIN_MFA_ENROLL',rotating,revoked.length]);
    return true;
  });
}
