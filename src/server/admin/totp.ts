/** RFC 6238 SHA-1, six digits, 30-second counter. Primitive only; no session activation.
 * The enrollment service must encrypt secrets with a separate key and atomically fence used counters.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
export const TOTP_PERIOD_MS=30_000;
export function generateTotpSecret():Buffer {return randomBytes(20);}
export function totpAtCounter(secret:Buffer,counter:number):string{
  if(secret.length<20||!Number.isSafeInteger(counter)||counter<0)throw new Error("INVALID_TOTP_INPUT");
  const msg=Buffer.alloc(8);msg.writeBigUInt64BE(BigInt(counter));
  const mac=createHmac("sha1",secret).update(msg).digest();
  const offset=mac[mac.length-1]&15;
  return ((mac.readUInt32BE(offset)&0x7fffffff)%1_000_000).toString().padStart(6,"0");
}
/** Returns accepted counter (not a boolean) for caller's atomic anti-replay persistence. */
export function verifyTotp(secret:Buffer,code:unknown,nowMs:number,lastAcceptedCounter:number|null):number|null{
  if(typeof code!=="string"||!/^\d{6}$/.test(code)||!Number.isSafeInteger(nowMs)||nowMs<0||secret.length<20)return null;
  if(lastAcceptedCounter!==null&&(!Number.isSafeInteger(lastAcceptedCounter)||lastAcceptedCounter<0))return null;
  const current=Math.floor(nowMs/TOTP_PERIOD_MS);
  for(const counter of [current,current-1,current+1]){
    if(counter<0||(lastAcceptedCounter!==null&&counter<=lastAcceptedCounter))continue;
    if(timingSafeEqual(Buffer.from(code),Buffer.from(totpAtCounter(secret,counter))))return counter;
  }
  return null;
}
