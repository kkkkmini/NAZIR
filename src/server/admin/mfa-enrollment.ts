/** Local/test only. Short-lived, encrypted challenge bound to the current administrator AND session.
 * No pending plaintext secret stored in DB, no password or OTP in the challenge.
 * The successful lifecycle transaction consumes a new TOTP and revokes all existing sessions.
 */
import {createCipheriv,createDecipheriv,createHmac,randomBytes} from "node:crypto";
import {verifyAdminPassword} from "./credentials";
import {requireAdminInTx,type AdminAuthDeps} from "./session-store";
import {generateTotpSecret} from "./totp";
import {enrollOrRotateAdminMfa} from "./mfa-lifecycle";
const TTL=5*60_000;
const context=(adminId:string,sessionId:string)=>Buffer.from("nazir:mfa-enrollment:v1:"+adminId+":"+sessionId);
const derived=(key:Buffer)=>createHmac("sha256",key).update("nazir:mfa-enrollment-key:v1").digest();
export function base32Secret(secret:Buffer):string{
  const alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";let bits=0,value=0,out="";
  for(const b of secret){value=(value<<8)|b;bits+=8;while(bits>=5){out+=alphabet[(value>>>(bits-5))&31];bits-=5;}}
  if(bits)out+=alphabet[(value<<(5-bits))&31];
  return out;
}
function seal(key:Buffer,adminId:string,sessionId:string,secret:Buffer,expires:number){
  const nonce=randomBytes(12),k=derived(key),buf=Buffer.alloc(28);
  secret.copy(buf);buf.writeBigUInt64BE(BigInt(expires),20);
  try{
    const cipher=createCipheriv("aes-256-gcm",k,nonce);cipher.setAAD(context(adminId,sessionId));
    const ct=Buffer.concat([cipher.update(buf),cipher.final()]);
    return ["v1",nonce.toString("base64url"),ct.toString("base64url"),cipher.getAuthTag().toString("base64url")].join(".");
  }finally{buf.fill(0);k.fill(0);}
}
function unseal(key:Buffer,adminId:string,sessionId:string,token:string):{secret:Buffer;expires:number}|null{
  if(!/^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{38}\.[A-Za-z0-9_-]{22}$/.test(token))return null;
  const [,n,c,t]=token.split("."),nonce=Buffer.from(n,"base64url"),ct=Buffer.from(c,"base64url"),tag=Buffer.from(t,"base64url");
  if([nonce,ct,tag].map(b=>b.toString("base64url")).join(".")!==[n,c,t].join("."))return null;
  const k=derived(key);let plain:Buffer|undefined;
  try{
    const cipher=createDecipheriv("aes-256-gcm",k,nonce);cipher.setAAD(context(adminId,sessionId));cipher.setAuthTag(tag);
    plain=Buffer.concat([cipher.update(ct),cipher.final()]);
    if(plain.length!==28)return null;
    const expires=Number(plain.readBigUInt64BE(20));if(!Number.isSafeInteger(expires))return null;
    return {secret:Buffer.from(plain.subarray(0,20)),expires};
  }catch{return null;}finally{plain?.fill(0);k.fill(0);}
}
type Account={password_hash:string;mfa_secret_encrypted:string|null};
async function snapshot(deps:AdminAuthDeps,token:string|null){
  return deps.tx(async tx=>{
    const a=await requireAdminInTx(tx,token,"READ",deps.allowPasswordOnly);if(!a)return null;
    const [account]=await tx<Account>("SELECT password_hash,mfa_secret_encrypted FROM admins WHERE id=$1::uuid",[a.id]);
    const [clock]=await tx<{ms:unknown}>("SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS ms",[]);
    const now=Number(clock?.ms);
    if(!account||!Number.isSafeInteger(now))return null;
    return {a,account,now};
  });
}
export async function beginMfaEnrollment(deps:AdminAuthDeps,token:string|null,password:string){
  if(!deps.allowPasswordOnly||!deps.mfaKey||deps.mfaKey.length!==32)return null;
  const key=deps.mfaKey,before=await snapshot(deps,token);if(!before)return null;
  await deps.limitLogin(before.a.email);
  if(!await verifyAdminPassword(password,before.account.password_hash))return null;
  const after=await snapshot(deps,token);
  if(!after||after.a.id!==before.a.id||after.a.sessionId!==before.a.sessionId||
    after.account.password_hash!==before.account.password_hash||after.account.mfa_secret_encrypted!==before.account.mfa_secret_encrypted)return null;
  const secret=generateTotpSecret(),expires=after.now+TTL;
  try{return {challenge:seal(key,after.a.id,after.a.sessionId,secret,expires),secret:base32Secret(secret),expiresAt:new Date(expires).toISOString(),requiresCurrentCode:after.account.mfa_secret_encrypted!==null};}
  finally{secret.fill(0);}
}
export async function finishMfaEnrollment(deps:AdminAuthDeps,token:string|null,input:{challenge:string;password:string;newCode:string;currentCode?:string}):Promise<boolean>{
  if(!deps.allowPasswordOnly||!deps.mfaKey||deps.mfaKey.length!==32)return false;
  const current=await snapshot(deps,token);if(!current)return false;
  const payload=unseal(deps.mfaKey,current.a.id,current.a.sessionId,input.challenge);
  if(!payload){await deps.limitLogin(current.a.email);await deps.limitMfa?.(current.a.email);return false;}
  try{
    if(payload.expires<=current.now||payload.expires>current.now+TTL){await deps.limitLogin(current.a.email);await deps.limitMfa?.(current.a.email);return false;}
    return await enrollOrRotateAdminMfa(deps,token,{password:input.password,newSecret:payload.secret,newCode:input.newCode,currentCode:input.currentCode,challengeExpiresAt:payload.expires,expectedSessionId:current.a.sessionId});
  }finally{payload.secret.fill(0);}
}
