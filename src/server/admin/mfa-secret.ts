/** Versioned authenticated encryption; a dedicated 32-byte key, never a password or CSRF key. */
import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
const aad=(adminId:string)=>Buffer.from('nazir:admin-totp:v1:'+adminId.toLowerCase());
export function parseMfaKey(raw:string):Buffer{
  if(!/^[A-Za-z0-9_-]{43}$/.test(raw))throw new Error('INVALID_MFA_KEY');
  const key=Buffer.from(raw,'base64url');
  if(key.length!==32||key.toString('base64url')!==raw)throw new Error('INVALID_MFA_KEY');
  return key;
}
export function encryptMfaSecret(key:Buffer,adminId:string,secret:Buffer):string{
  if(key.length!==32||secret.length!==20)throw new Error('INVALID_MFA_INPUT');
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
  cipher.setAAD(aad(adminId));
  const ciphertext=Buffer.concat([cipher.update(secret),cipher.final()]);
  return ['v1',iv.toString('base64url'),ciphertext.toString('base64url'),cipher.getAuthTag().toString('base64url')].join('.');
}
export function decryptMfaSecret(key:Buffer,adminId:string,envelope:string):Buffer{
  if(key.length!==32||!/^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{27}\.[A-Za-z0-9_-]{22}$/.test(envelope))throw new Error('INVALID_MFA_ENVELOPE');
  const [,i,c,t]=envelope.split('.'),iv=Buffer.from(i,'base64url'),ct=Buffer.from(c,'base64url'),tag=Buffer.from(t,'base64url');
  if([iv,ct,tag].map(b=>b.toString('base64url')).join('.')!==[i,c,t].join('.'))throw new Error('INVALID_MFA_ENVELOPE');
  const decipher=createDecipheriv('aes-256-gcm',key,iv);decipher.setAAD(aad(adminId));decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct),decipher.final()]);
}
