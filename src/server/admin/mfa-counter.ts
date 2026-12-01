import type {SqlExecutor} from '../db/sql';
import {decryptMfaSecret} from './mfa-secret';
import {verifyTotp} from './totp';
/** Caller must hold the admin row lock, verify password, and apply shared login rate limits first.
 * Counter consumption and session insertion MUST share one transaction.
 */
export async function consumeAdminTotp(tx:SqlExecutor,adminId:string,key:Buffer,code:unknown,nowMs:number):Promise<boolean>{
  const [a]=await tx<{mfa_secret_encrypted:string|null;mfa_last_counter:bigint|string|null;is_active:boolean}>(`SELECT mfa_secret_encrypted,mfa_last_counter,is_active FROM admins WHERE id=$1::uuid FOR UPDATE`,[adminId]);
  if(!a?.is_active||!a.mfa_secret_encrypted)return false;
  let secret:Buffer;
  try{secret=decryptMfaSecret(key,adminId,a.mfa_secret_encrypted);}catch{return false;}
  let counter:number|null;
  try{counter=verifyTotp(secret,code,nowMs,a.mfa_last_counter===null?null:Number(a.mfa_last_counter));}finally{secret.fill(0);}
  if(counter===null)return false;
  return (await tx(`UPDATE admins SET mfa_last_counter=$2::bigint,updated_at=clock_timestamp() WHERE id=$1::uuid AND (mfa_last_counter IS NULL OR mfa_last_counter<$2::bigint) RETURNING id`,[adminId,String(counter)])).length===1;
}
