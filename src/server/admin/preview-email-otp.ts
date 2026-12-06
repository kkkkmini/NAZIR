/** Strictly isolated Preview alternative; email is not a production MFA factor. */
import { createHmac } from 'node:crypto';
import { rehearsalOperationsAllowed } from '../config/rehearsal-preview';
export interface PreviewEmailOtpConfig {account:string;recipient:string;apiKey:string}
const ACCOUNT='director-preview@example.test';
export function previewEmailOtpConfig(env:Record<string,string|undefined>):PreviewEmailOtpConfig|null {
  if(!rehearsalOperationsAllowed(env)||env.NAZIR_ADMIN_STRICT_MFA!=='true'||env.NAZIR_ADMIN_EMAIL_OTP_ENABLED!=='true')return null;
  const recipient=env.NAZIR_ADMIN_EMAIL_OTP_RECIPIENT?.trim();const apiKey=env.RESEND_API_KEY?.trim();
  if(!recipient||recipient.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)||recipient.endsWith('.test')||!apiKey)return null;
  return {account:ACCOUNT,recipient,apiKey};
}
interface EmailAccount {id:string;email:string;role:string;is_active:boolean;password_hash:string;mfa_secret_encrypted:string|null}
export function matchesPreviewEmail(email:string,c:PreviewEmailOtpConfig):boolean{return email.trim().toLowerCase()===c.recipient.toLowerCase();}
export function eligibleEmailAccount(a:EmailAccount,c:PreviewEmailOtpConfig):boolean{return a.is_active&&a.role==='STAFF'&&a.email===c.account&&a.mfa_secret_encrypted!==null;}
export function emailOtpDigest(key:Buffer,a:EmailAccount,c:PreviewEmailOtpConfig,binding:string,code:string):string {
  return createHmac('sha256',key).update(JSON.stringify(['nazir-preview-email-passwordless-v2',a.id,a.email,a.password_hash,a.mfa_secret_encrypted,c.recipient,binding,code])).digest('hex');
}
export async function sendPreviewEmailOtp(config:PreviewEmailOtpConfig,recipient:string,code:string):Promise<void>{
  if(recipient!==config.recipient||!/^\d{6}$/.test(code))throw new Error('EMAIL_OTP_SEND_FAILED');
  try {
    const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${config.apiKey}`,'Content-Type':'application/json'},body:JSON.stringify({from:'NAZIR Preview <onboarding@resend.dev>',to:[recipient],subject:'NAZIR 관리자 테스트 인증번호',text:`NAZIR 테스트 관리자 인증번호: ${code}\n5분 동안 유효합니다. 요청하지 않았다면 무시하세요.`}),signal:AbortSignal.timeout(8000),cache:'no-store'});
    if(!r.ok)throw new Error('EMAIL_OTP_SEND_FAILED');
  } catch {throw new Error('EMAIL_OTP_SEND_FAILED');}
}
