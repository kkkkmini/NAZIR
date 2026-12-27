/** Admin login/logout/me HTTP contract, provisional until Q-015 is settled. */
import { BINDING_COOKIE, isValidToken, readCookie } from '../lib/cookies';
import { assertCsrf } from '../lib/csrf';
import { AppError, retryAfterHeader, toErrorResponse } from '../lib/errors';
import type { SecurityConfig } from '../lib/secrets';
import { ADMIN_COOKIE, adminCookie } from './credentials';
import { AdminPermissionDenied, AdminReauthRequired, issuePreviewEmailOtp, loginAdmin, logoutAdmin, requireAdminInTx, type AdminAuthDeps } from './session-store';
import { previewEmailOtpConfig, resolvePreviewEmailOtp, sendPreviewEmailOtp } from './preview-email-otp';
export interface AdminRouteDeps extends AdminAuthDeps { security: () => SecurityConfig }
const invalid = () => new AppError('VALIDATION_FAILED','요청 형식이 올바르지 않습니다.');
export function response(body: unknown, status: number, cookie?: string, extra: Record<string,string> = {}): Response {
  const headers = new Headers({'Cache-Control':'no-store', ...extra});
  if (cookie) headers.append('Set-Cookie',cookie);
  return status === 204 ? new Response(null,{status,headers}) : Response.json(body,{status,headers});
}
export function unauthorized(): Response { return response({error:{code:'ADMIN_AUTH_REQUIRED',message:'관리자 인증을 확인할 수 없습니다.',details:{}}},401); }
export function unavailable(): Response { return response({error:{code:'ADMIN_AUTH_UNAVAILABLE',message:'관리자 인증을 사용할 수 없습니다.',details:{}}},503); }
export function failure(error: unknown): Response {
  if (error instanceof AdminReauthRequired) return response({error:{code:'ADMIN_REAUTH_REQUIRED',message:'이메일 인증 후 다시 진행해 주세요.',details:{}}},403);
  if (error instanceof AdminPermissionDenied) return response({error:{code:'ADMIN_PERMISSION_DENIED',message:'권한이 없습니다.',details:{}}},403);
  const {status,body}=toErrorResponse(error);
  return response(body,status,undefined,retryAfterHeader(error));
}
export function token(request: Request): string | null { return readCookie(request.headers.get('cookie'),ADMIN_COOKIE); }
export function csrf(request: Request,deps: AdminRouteDeps): void {
  const security=deps.security();
  const binding=readCookie(request.headers.get('cookie'),BINDING_COOKIE);
  assertCsrf(request.headers,security.appOrigin,security.csrfKeys,isValidToken(binding)?binding:null);
}
/** Bound streamed input, even when Content-Length is absent or false. */
export async function limitedText(request: Request): Promise<string> {
  if (!request.body) return '';
  const reader=request.body.getReader(); const decoder=new TextDecoder('utf-8',{fatal:true}); let size=0; let result='';
  try { for (;;) { const {done,value}=await reader.read(); if (done) break; size+=value.byteLength; if(size>4096){await reader.cancel();throw invalid();} result+=decoder.decode(value,{stream:true}); } return result+decoder.decode(); }
  catch { throw invalid(); } finally { reader.releaseLock(); }
}
async function loginBody(request: Request,sendOnly=false): Promise<{email:string;password:string|null;mfaCode?:string;emailCode?:string;remember?:boolean}> {
  if ((request.headers.get('content-type')??'').split(';')[0].trim().toLowerCase()!=='application/json') throw invalid();
  let data: unknown; try{data=JSON.parse(await limitedText(request));}catch{throw invalid();}
  if (!data || typeof data!=='object' || Array.isArray(data) || Object.keys(data).some(key=>!['email','password','mfaCode','emailCode','remember'].includes(key))) throw invalid();
  const {email,password,mfaCode,emailCode,remember}=data as {email?:unknown;password?:unknown;mfaCode?:unknown;emailCode?:unknown;remember?:unknown};
  if(remember!==undefined&&typeof remember!=='boolean')throw invalid();
  if(typeof email!=='string'||email.length>254||!/^\S+@\S+\.\S+$/.test(email)) throw invalid();
  if(sendOnly){if(password!==undefined||mfaCode!==undefined||emailCode!==undefined||remember!==undefined)throw invalid();return {email,password:null};}
  if(emailCode!==undefined){
    if(password!==undefined||mfaCode!==undefined||typeof emailCode!=='string'||!/^\d{6}$/.test(emailCode))throw invalid();
    return {email,password:null,emailCode,remember};
  }
  if(remember!==undefined)throw invalid();
  if(typeof password!=='string'||!password.length||Buffer.byteLength(password,'utf8')>1024)throw invalid();
  if(mfaCode!==undefined&&(typeof mfaCode!=='string'||!/^\d{6}$/.test(mfaCode))) throw invalid();
  return {email,password,mfaCode};
}
export async function handleAdminLogin(request: Request,deps: AdminRouteDeps): Promise<Response> {
  try {
    if (!deps.allowPasswordOnly) return unavailable();
    csrf(request,deps);
    const {email,password,mfaCode,emailCode,remember}=await loginBody(request);
    const config=emailCode!==undefined?(resolvePreviewEmailOtp(process.env,email)??previewEmailOtpConfig(process.env)):null;
    const binding=readCookie(request.headers.get('cookie'),BINDING_COOKIE);
    if(emailCode!==undefined&&(!config||!isValidToken(binding)))return unavailable();
    const proof=emailCode!==undefined&&config&&isValidToken(binding)?{code:emailCode,binding,config}:undefined;
    const result=await loginAdmin(deps,email,password,token(request),mfaCode,proof,{remember,userAgent:request.headers.get('user-agent')});
    if(!result) return unauthorized();
    const {id,name,role}=result.admin;
    return response({id,name,role},200,adminCookie(result.token,result.maxAgeSeconds));
  } catch(error){return failure(error);}
}
export async function handleAdminMe(request: Request,deps: AdminRouteDeps): Promise<Response> {
  try {
    if(!deps.allowPasswordOnly) return unavailable();
    const sessionToken=token(request);
    if(!isValidToken(sessionToken)) return unauthorized();
    const a=await deps.tx(tx=>requireAdminInTx(tx,sessionToken,'READ',deps.allowPasswordOnly));
    return a ? response({id:a.id,name:a.name,role:a.role},200) : unauthorized();
  } catch(error){return failure(error);}
}
export async function handleAdminLogout(request: Request,deps: AdminRouteDeps): Promise<Response> {
  try {
    csrf(request,deps);
    const body=(await limitedText(request)).trim(); if(body && body!=='{}') {let parsed:unknown;try{parsed=JSON.parse(body);}catch{throw invalid();}if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||Object.keys(parsed).length)throw invalid();}
    await logoutAdmin(deps.tx,token(request));
    return response(null,204,adminCookie('',0));
  } catch(error){return failure(error);}
}

export async function handlePreviewEmailCode(request:Request,deps:AdminRouteDeps):Promise<Response>{
  try{
    const config=previewEmailOtpConfig(process.env);
    if(!config||deps.allowPasswordOnly!=='MFA_REQUIRED')return unavailable();
    csrf(request,deps);
    const {email}=await loginBody(request,true);
    const binding=readCookie(request.headers.get('cookie'),BINDING_COOKIE);
    if(!isValidToken(binding))return unauthorized();
    const selected=resolvePreviewEmailOtp(process.env,email);
    if(selected)await issuePreviewEmailOtp(deps,email,binding,selected,(recipient,code)=>sendPreviewEmailOtp(selected,recipient,code));
    else {await deps.limitLogin(email.toLowerCase());await deps.limitMfa?.(email.toLowerCase());}
    return response({sent:true},200); // Same response for unapproved addresses and cooldown.
  }catch(error){return failure(error);}
}
