import { BINDING_COOKIE, isValidToken, readCookie } from '../lib/cookies';
import { AppError } from '../lib/errors';
import { adminCookie } from './credentials';
import { csrf, failure, limitedText, response, token, unauthorized, unavailable, type AdminRouteDeps } from './auth-route';
import { listAdminDeviceSessions, reauthenticateAdmin, requireAdminInTx, requireFreshRememberedAdmin, revokeOtherAdminSessions, type ReauthInput } from './session-store';
import { ADMIN_ACCOUNT_CHANGE_MS } from './session-policy';
import { sendPreviewEmailOtp } from './preview-email-otp';
const invalid=()=>new AppError('VALIDATION_FAILED','요청 형식이 올바르지 않습니다.');
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
async function body(request:Request):Promise<Record<string,unknown>>{
  if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')throw invalid();
  let data:unknown;try{data=JSON.parse(await limitedText(request));}catch{throw invalid();}
  if(!data||typeof data!=='object'||Array.isArray(data))throw invalid();
  return data as Record<string,unknown>;
}
export async function handleAdminDeviceSessions(request:Request,deps:AdminRouteDeps):Promise<Response>{
  try{
    if(!deps.allowPasswordOnly)return unavailable();
    const session=token(request);if(!isValidToken(session))return unauthorized();
    if(request.method==='GET'){
      const data=await deps.tx(async tx=>{const a=await requireAdminInTx(tx,session,'READ',deps.allowPasswordOnly);return a?listAdminDeviceSessions(tx,a):null;});
      return data?response({items:data},200):unauthorized();
    }
    csrf(request,deps);const input=await body(request);
    if(Object.keys(input).join(',')!=='sessionId'||(input.sessionId!==null&&(typeof input.sessionId!=='string'||!uuid.test(input.sessionId))))throw invalid();
    const target=input.sessionId as string|null;
    const count=await deps.tx(async tx=>{
      const a=await requireAdminInTx(tx,session,'READ',deps.allowPasswordOnly);if(!a)return null;
      await requireFreshRememberedAdmin(tx,a,ADMIN_ACCOUNT_CHANGE_MS);
      return revokeOtherAdminSessions(tx,a,target);
    });
    return count===null?unauthorized():response({revoked:count},200);
  }catch(e){return failure(e);}
}
export async function handleAdminReauth(request:Request,deps:AdminRouteDeps):Promise<Response>{
  try{
    if(deps.allowPasswordOnly!=='MFA_REQUIRED')return unavailable();
    csrf(request,deps);
    const session=token(request),binding=readCookie(request.headers.get('cookie'),BINDING_COOKIE);
    if(!isValidToken(session)||!isValidToken(binding))return unauthorized();
    const raw=await body(request);
    const keys=Object.keys(raw).sort().join(',');
    const input:ReauthInput=raw.action==='send'&&keys==='action'?{action:'send'}:raw.action==='verify'&&keys==='action,code'&&typeof raw.code==='string'&&/^\d{6}$/.test(raw.code)?{action:'verify',code:raw.code}:(()=>{throw invalid();})();
    const result=await reauthenticateAdmin(deps,session,binding,input,sendPreviewEmailOtp);
    if(!result)return response({error:{code:'ADMIN_REAUTH_INVALID',message:'인증번호가 올바르지 않거나 만료되었습니다. 세션이 만료되었다면 다시 로그인해 주세요.',details:{}}},403);
    if('cooldown' in result)throw new AppError('RATE_LIMITED','잠시 후 인증번호를 다시 요청해 주세요.',{retryAfterSeconds:60});
    if('sent' in result)return response({sent:true},200);
    return response({verified:true},200,adminCookie(result.token,result.maxAgeSeconds));
  }catch(e){return failure(e);}
}
