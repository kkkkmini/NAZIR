/** Strictly isolated Preview alternative; email is not a production MFA factor. */
import { createHmac } from 'node:crypto';
import { adminCan } from './session-policy';
import { rehearsalOperationsAllowed } from '../config/rehearsal-preview';
import {manualTransferPreviewAllowed,stagingQaAllowed} from '../config/manual-transfer-preview';
import {protectedPhase1QaAllowed} from '../config/phase1-protected-qa';
export interface PreviewEmailOtpConfig {account:string;recipient:string;apiKey:string;allowTestOperations?:boolean;manualTransferTest?:boolean;managed?:boolean;from?:string;protectedQa?:boolean;stagingQa?:boolean}
const ACCOUNT='director-preview@example.test';
export function previewEmailOtpConfig(env:Record<string,string|undefined>):PreviewEmailOtpConfig|null {
  if(stagingQaAllowed(env)){
    if(env.NAZIR_ADMIN_STRICT_MFA!=="true"||env.NAZIR_ADMIN_EMAIL_OTP_ENABLED!=="true"||!/^\d{6}$/.test(env.NAZIR_STAGING_OTP??""))return null;
    return {account:ACCOUNT,recipient:ACCOUNT,apiKey:"disabled-staging",managed:true,stagingQa:true,manualTransferTest:true,allowTestOperations:true};
  }
  if (protectedPhase1QaAllowed(env)) {
    const recipient=env.NAZIR_PHASE1_QA_ADMIN_EMAIL?.trim().toLowerCase();
    const apiKey=env.RESEND_API_KEY?.trim(),from=env.NAZIR_ADMIN_EMAIL_FROM?.trim();
    if(env.NAZIR_ADMIN_STRICT_MFA!=="true"||env.NAZIR_ADMIN_EMAIL_OTP_ENABLED!=="true"||
       !recipient||recipient.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)||recipient.endsWith(".test")||
       !apiKey||apiKey==="disabled-manual-transfer-preview"||!from||
       !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(from)||from.toLowerCase().endsWith("@resend.dev"))return null;
    // One explicitly enrolled QA operator. Email proof is NOT TOTP or public production authority.
    return {account:recipient,recipient,apiKey,from,managed:true,protectedQa:true,manualTransferTest:true,allowTestOperations:true};
  }
  const manual=manualTransferPreviewAllowed(env);
  if((!rehearsalOperationsAllowed(env)&&!manual)||env.NAZIR_ADMIN_STRICT_MFA!=='true'||env.NAZIR_ADMIN_EMAIL_OTP_ENABLED!=='true')return null;
  const recipient=env.NAZIR_ADMIN_EMAIL_OTP_RECIPIENT?.trim();const apiKey=env.RESEND_API_KEY?.trim();
  if(!recipient||recipient.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)||recipient.endsWith('.test')||!apiKey||apiKey==='disabled-manual-transfer-preview')return null;
  return {account:ACCOUNT,recipient,apiKey,...(manual?{manualTransferTest:true}:{}),...(env.NAZIR_ADMIN_EMAIL_OTP_TEST_OPERATIONS==='true'?{allowTestOperations:true}:{})};
}
interface EmailAccount {id:string;email:string;role:string;is_active:boolean;password_hash:string;mfa_secret_encrypted:string|null}
export const MANAGED_EMAIL_PASSWORD="!managed-email-only-v1";
/** New recipients are opt-in and limited to the existing exact isolated Preview.
 * The verified sending identity must be configured separately from Resend's sandbox sender. */
export function managedAccountsEnabled(env:Record<string,string|undefined>):boolean {
  const config=previewEmailOtpConfig(env);
  return config?.manualTransferTest===true&&config.allowTestOperations===true&&env.NAZIR_ADMIN_PROFILE_EDIT_ENABLED==="true";
}
export function managedEmailEnabled(env:Record<string,string|undefined>):boolean {
  const base=previewEmailOtpConfig(env),from=env.NAZIR_ADMIN_EMAIL_FROM?.trim();
  return !!base?.manualTransferTest&&base.allowTestOperations===true&&env.NAZIR_ADMIN_MANAGED_EMAIL_ENABLED==="true"&&!!from&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(from)&&!from.toLowerCase().endsWith("@resend.dev");
}
export function resolvePreviewEmailOtp(env:Record<string,string|undefined>,email:string):PreviewEmailOtpConfig|null{
  const base=previewEmailOtpConfig(env);
  if(!base)return null;
  if(matchesPreviewEmail(email,base))return base;
  const address=email.trim().toLowerCase();
  if(!managedEmailEnabled(env)||address===base.account||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)||address.endsWith(".test"))return null;
  return {...base,account:address,recipient:address,managed:true,from:env.NAZIR_ADMIN_EMAIL_FROM!.trim()};
}
export function previewEmailOtpForAccount(env:Record<string,string|undefined>,email:string):PreviewEmailOtpConfig|null{
  const base=previewEmailOtpConfig(env);
  return base?.account===email?base:resolvePreviewEmailOtp(env,email);
}
export function matchesPreviewEmail(email:string,c:PreviewEmailOtpConfig):boolean{return email.trim().toLowerCase()===c.recipient.toLowerCase();}
export function eligibleEmailAccount(a:EmailAccount,c:PreviewEmailOtpConfig):boolean{return a.is_active&&(a.role==='STAFF'||(a.role==='SUPER_ADMIN'&&c.allowTestOperations===true))&&a.email===c.account&&(c.managed?a.password_hash===MANAGED_EMAIL_PASSWORD&&a.mfa_secret_encrypted===null:a.mfa_secret_encrypted!==null);}
export function emailOtpDigest(key:Buffer,a:EmailAccount,c:PreviewEmailOtpConfig,binding:string,code:string,sessionId?:string):string {
  return createHmac('sha256',key).update(JSON.stringify(['nazir-preview-email-passwordless-v2',a.id,a.email,a.password_hash,a.mfa_secret_encrypted,c.recipient,binding,code,...(sessionId?['session-reauth-v1',sessionId]:[])])).digest('hex');
}
export function previewEmailOtpMessage(code:string){
  if(!/^\d{6}$/.test(code))throw new Error('EMAIL_OTP_SEND_FAILED');
  return {
    subject:'[NAZIR] 관리자 테스트 로그인 인증번호',
    text:`NAZIR 테스트 관리자 인증번호: ${code}\n발급 후 5분간 유효합니다. 인증번호를 복사해 로그인 화면에 입력하세요. 본인이 요청하지 않았다면 무시하고 다른 사람과 공유하지 마세요.`,
    html:`<!doctype html><html lang="ko"><body style="margin:0;background:#f6f6f6;color:#222;font-family:Arial,'Apple SD Gothic Neo','Malgun Gothic',sans-serif"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#fff;border:1px solid #e8e8e8"><tr><td style="padding:32px"><div style="font-size:25px;font-weight:bold;letter-spacing:-1px;border-bottom:1px solid #e8e8e8;padding-bottom:18px">NAZIR</div><h1 style="font-size:22px;margin:28px 0 12px">로그인 인증번호</h1><p style="font-size:14px;line-height:1.65;color:#555">아래 인증번호를 복사하여 관리자 테스트 로그인 화면에 입력해 주세요.</p><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f7f7f7"><tr><td align="center" style="padding:28px 10px"><div style="font-size:12px;color:#666">인증번호</div><div style="font-size:36px;font-weight:bold;letter-spacing:2px;user-select:all;margin:12px 0">${code}</div><div style="font-size:12px;color:#666">발급 후 5분간 유효합니다.</div></td></tr></table><p style="font-size:13px;color:#555;line-height:1.65;margin-top:24px">본인이 요청하지 않았다면 이 메일을 무시해 주세요. 인증번호는 다른 사람에게 공유하지 마세요.</p><p style="font-size:11px;color:#777;border-top:1px solid #e8e8e8;padding-top:16px">© NAZIR · 자동 발송 메일</p></td></tr></table></td></tr></table></body></html>`
  };
}
export async function sendPreviewEmailOtp(config:PreviewEmailOtpConfig,recipient:string,code:string):Promise<void>{
  if(recipient!==config.recipient||!/^\d{6}$/.test(code))throw new Error('EMAIL_OTP_SEND_FAILED');
  if(config.stagingQa){if(!stagingQaAllowed(process.env))throw new Error("EMAIL_OTP_SEND_FAILED");return;}
  try {
    const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${config.apiKey}`,'Content-Type':'application/json'},body:JSON.stringify({from:config.from??'NAZIR Preview <onboarding@resend.dev>',to:[recipient],...previewEmailOtpMessage(code)}),signal:AbortSignal.timeout(8000),cache:'no-store'});
    if(!r.ok)throw new Error('EMAIL_OTP_SEND_FAILED');
  } catch {throw new Error('EMAIL_OTP_SEND_FAILED');}
}

// Explicit test-only business actions. Never treat an email proof as a TOTP proof.
// External execution/retry, PII reveal and administrator management remain excluded.
const TEST_ACTIONS=new Set(['SEAT_BLOCK','SEAT_UNBLOCK','REFUND_REQUEST','REFUND_WITHDRAW','REFUND_APPROVE','REFUND_RECORD','REFUND_VERIFY','REVIEW_GENERAL','AUDIT_READ']);
const PHASE1_OPERATION_ACTIONS=new Set([...TEST_ACTIONS,'READ','SEAT_UNBLOCK','BANK_RECEIPT_READ','BANK_RECEIPT_RECORD','BANK_RECEIPT_APPROVE','SALES_CONTROL']);
export function previewEmailActionAllowed(c:PreviewEmailOtpConfig,role:string,action:string,requireMfa:boolean):boolean {
  if((c.protectedQa||c.stagingQa)&&c.allowTestOperations&&c.manualTransferTest) {
    return PHASE1_OPERATION_ACTIONS.has(action)&&adminCan(role,action);
  }
  if(action==='READ')return !requireMfa;
  const transferAction=c.manualTransferTest===true&&['BANK_RECEIPT_READ','BANK_RECEIPT_RECORD','BANK_RECEIPT_APPROVE','SALES_CONTROL'].includes(action);
  return c.allowTestOperations===true&&role==='SUPER_ADMIN'&&(TEST_ACTIONS.has(action)||transferAction);
}

/** Only the approved director in the isolated mock rehearsal can receive unmasked synthetic order data. */
export function previewMockOrderContactAllowed(env:Record<string,string|undefined>,admin:{email:string;role:string}):boolean {
 const config=previewEmailOtpConfig(env);
 return !!config&&!config.manualTransferTest&&config.allowTestOperations===true&&admin.role==='SUPER_ADMIN'&&admin.email===config.account;
}

/** Only the configured director in exact isolated manual transfer Preview. No production PII grant. */
export function previewManualOrderContactAllowed(env:Record<string,string|undefined>,admin:{email:string;role:string}):boolean {
 const config=previewEmailOtpConfig(env);
 return !!config&&!config.protectedQa&&config.manualTransferTest===true&&config.allowTestOperations===true&&admin.role==="SUPER_ADMIN"&&admin.email===config.account;
}
