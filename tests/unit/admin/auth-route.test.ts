import { describe, expect, it } from 'vitest';
import { issueCsrfToken } from '../../../src/server/lib/csrf';
import { AppError } from '../../../src/server/lib/errors';
import { newAdminToken } from '../../../src/server/admin/credentials';
import { handleAdminLogin, handleAdminLogout, handleAdminMe, type AdminRouteDeps } from '../../../src/server/admin/auth-route';
import { parsePolicyOverrides, resolvePolicy } from '../../../src/server/rate-limit/policies';
const binding=newAdminToken();const origin='https://example.test';
const ring={name:'NAZIR_CSRF',currentVersion:'v1',keys:new Map([['v1',Buffer.alloc(32,7)]])};
const csrf=issueCsrfToken(ring,binding);
const headers={'origin':origin,'sec-fetch-site':'same-origin','x-csrf-token':csrf,'cookie':`__Host-nz_bind=${binding}`,'content-type':'application/json'};
const request=(body:unknown,overrides:Record<string,string>={})=>new Request(`${origin}/api/v1/admin/auth/login`,{method:'POST',headers:{...headers,...overrides},body:JSON.stringify(body)});
function deps(overrides:Partial<AdminRouteDeps>={}):AdminRouteDeps{return {security:()=>({appOrigin:origin,csrfKeys:ring}),tx:async()=>{throw new Error('DB must not be accessed');},limitLogin:async()=>{throw new Error('Limiter must not be accessed');},allowPasswordOnly:true,...overrides};}
const body={email:'admin@example.test',password:'test-password'};
describe('admin HTTP security',()=>{
  it('rejects missing or invalid CSRF token before DB access',async()=>{expect((await handleAdminLogin(request(body,{'x-csrf-token':'bad'}),deps())).status).toBe(403);});
  it('rejects cross-origin login',async()=>{expect((await handleAdminLogin(request(body,{origin:'https://evil.example'}),deps())).status).toBe(403);});
  it('rejects extra login fields and oversized bodies',async()=>{expect((await handleAdminLogin(request({...body,role:'SUPER_ADMIN'}),deps())).status).toBe(400);expect((await handleAdminLogin(request({...body,password:'x'.repeat(5000)}),deps())).status).toBe(400);});
  it('returns 429 and Retry-After without accessing credential data',async()=>{const result=await handleAdminLogin(request(body),deps({limitLogin:async()=>{throw new AppError('RATE_LIMITED','limited',{retryAfterSeconds:30});}}));expect(result.status).toBe(429);expect(result.headers.get('Retry-After')).toBe('30');});
  it('fails closed on rate limit store outage',async()=>{expect((await handleAdminLogin(request(body),deps({limitLogin:async()=>{throw new AppError('RATE_LIMIT_UNAVAILABLE','unavailable');}}))).status).toBe(503);});
  it('blocks password-only access when disabled',async()=>{expect((await handleAdminLogin(request(body),deps({allowPasswordOnly:false}))).status).toBe(503);});
  it('returns 401 for missing or duplicate admin session cookies without DB access',async()=>{expect((await handleAdminMe(new Request(origin),deps())).status).toBe(401);const t=newAdminToken();expect((await handleAdminMe(new Request(origin,{headers:{cookie:`__Host-nz_admin=${t}; __Host-nz_admin=${t}`}}),deps())).status).toBe(401);});
  it('logout without an existing session is idempotent but still CSRF-protected',async()=>{const r=await handleAdminLogout(request({}),deps());expect(r.status).toBe(204);expect(r.headers.get('Set-Cookie')).toContain('Max-Age=0');expect((await handleAdminLogout(request({},{'x-csrf-token':'bad'}),deps())).status).toBe(403);});
  it('admin rate policies use approved defaults and configurable overrides; existing identity policy unchanged',()=>{expect(resolvePolicy('admin.login.ip',new Map()).limit).toBe(60);expect(resolvePolicy('admin.login.email',new Map()).limit).toBe(5);const p=parsePolicyOverrides({NAZIR_RATE_LIMIT_POLICIES:'admin.login.ip=10/600,admin.login.email=5/900'});expect(resolvePolicy('admin.login.ip',p).limit).toBe(10);expect(resolvePolicy('admin.login.email',p).windowMs).toBe(900000);expect(resolvePolicy('identity.start.ip',p).limit).toBe(60);});
});

it('validates MFA input without accessing credentials and retains the environment gate',async()=>{
 for(const mfaCode of [null,123456,'12345','1234567','abcdef']) expect((await handleAdminLogin(request({...body,mfaCode}),deps())).status).toBe(400);
 expect((await handleAdminLogin(request({...body,mfaCode:'123456'}),deps({limitLogin:async()=>{throw new AppError('RATE_LIMITED','limited',{retryAfterSeconds:30});}}))).status).toBe(429);
 expect((await handleAdminLogin(request({...body,mfaCode:'123456'}),deps({allowPasswordOnly:false,mfaKey:Buffer.alloc(32)}))).status).toBe(503);
});

import { handleRefundVerify } from '../../../src/server/admin/refund-verify-route';
it('refund verify rejects injected evidence, invalid identifiers and disabled environment',async()=>{
 const id='00000000-0000-4000-8000-000000000001';
 const verifyRequest=(value:unknown)=>request(value,{cookie:`__Host-nz_bind=${binding}; __Host-nz_admin=${newAdminToken()}`});
 const d={...deps(),provider:null};
 expect((await handleRefundVerify(verifyRequest({amount:1000}),d,id)).status).toBe(400);
 expect((await handleRefundVerify(verifyRequest({providerRefundId:null}),d,id)).status).toBe(400);
 expect((await handleRefundVerify(verifyRequest({}),d,'bad')).status).toBe(400);
 expect((await handleRefundVerify(request({}),d,id)).status).toBe(401);
 expect((await handleRefundVerify(verifyRequest({}),{...d,allowPasswordOnly:false},id)).status).toBe(503);
});

import {handleMfaEnrollment} from "../../../src/server/admin/mfa-route";
it("MFA enrollment HTTP rejects cross-origin, injected secret, missing session and disabled runtime",async()=>{
 const d=deps({mfaKey:Buffer.alloc(32)});
 const cookie=`__Host-nz_bind=${binding}; __Host-nz_admin=${newAdminToken()}`;
 expect((await handleMfaEnrollment(request({password:"x"},{cookie,origin:"https://evil.example"}),d,"begin")).status).toBe(403);
 expect((await handleMfaEnrollment(request({password:"x",secret:"injected"},{cookie}),d,"begin")).status).toBe(400);
 expect((await handleMfaEnrollment(request({password:"x"}),d,"begin")).status).toBe(401);
 expect((await handleMfaEnrollment(request({password:"x"},{cookie}),{...d,allowPasswordOnly:false},"begin")).status).toBe(503);
 expect((await handleMfaEnrollment(request({password:"x",challenge:"test",newCode:"12345"},{cookie}),d,"finish")).status).toBe(400);
});


it("MFA limiter rejects before credential lookup and preserves Retry-After",async()=>{
 const result=await handleAdminLogin(request({...body,mfaCode:"123456"}),deps({limitLogin:async()=>{},limitMfa:async()=>{throw new AppError("RATE_LIMITED","limited",{retryAfterSeconds:30});}}));
 expect(result.status).toBe(429);expect(result.headers.get("Retry-After")).toBe("30");
 expect(resolvePolicy("admin.mfa.email",new Map())).toMatchObject({limit:5,windowMs:600000});
});
import {handlePiiReveal} from "../../../src/server/admin/pii-reveal-route";
import {parsePiiReveal} from "../../../src/server/admin/pii-reveal";
it("PII reveal is scoped, CSRF protected and rejects arbitrary reasons/fields",async()=>{
 const id="00000000-0000-4000-8000-000000000001";
 const d={...deps({mfaKey:Buffer.alloc(32)}),piiKeys:()=>ring};
 const cookie=`__Host-nz_bind=${binding}; __Host-nz_admin=${newAdminToken()}`;
 const value={field:"customerPhone",reason:"CUSTOMER_CONTACT"};
 expect((await handlePiiReveal(request(value,{cookie,origin:"https://evil.example"}),d,id)).status).toBe(403);
 expect((await handlePiiReveal(request(value),d,id)).status).toBe(401);
 expect((await handlePiiReveal(request(value,{cookie}),{...d,allowPasswordOnly:false},id)).status).toBe(503);
 expect(()=>parsePiiReveal({...value,reason:"raw personal data"})).toThrow();
 expect(()=>parsePiiReveal({...value,field:"customerEmail"})).toThrow();
 expect(()=>parsePiiReveal({...value,extra:true})).toThrow();
});

import {handleAccountControl} from "../../../src/server/admin/account-control-route";
import {parseAccountControl} from "../../../src/server/admin/account-control";
it("account control never accepts role/credential changes and requires CSRF/session",async()=>{
 const id="00000000-0000-4000-8000-000000000001";
 const d={
  ...deps({mfaKey:Buffer.alloc(32)}),
  limitAccountControl: async () => { throw new Error("Account control limiter must not be accessed"); },
 };
 const cookie=`__Host-nz_bind=${binding}; __Host-nz_admin=${newAdminToken()}`;
 const input={action:"DEACTIVATE",reason:"STAFF_DEPARTURE"};
 expect((await handleAccountControl(request(input,{cookie,origin:"https://evil.example"}),d,id)).status).toBe(403);
 expect((await handleAccountControl(request(input),d,id)).status).toBe(401);
 expect((await handleAccountControl(request(input,{cookie}),{...d,allowPasswordOnly:false},id)).status).toBe(503);
 expect(()=>parseAccountControl({...input,role:"SUPER_ADMIN"})).toThrow();
 expect(()=>parseAccountControl({action:"RESET_MFA",reason:"SECURITY_INCIDENT"})).toThrow();
});

import {handleMonitoringRead} from "../../../src/server/admin/monitoring-route";
it("monitoring read requires configured MFA, session and bounded allowlisted query",async()=>{
 const d=deps({mfaKey:Buffer.alloc(32)});
 const cookie=`__Host-nz_admin=${newAdminToken()}`;
 expect((await handleMonitoringRead(new Request(origin),d)).status).toBe(401);
 expect((await handleMonitoringRead(new Request(origin,{headers:{cookie}}),{...d,allowPasswordOnly:false})).status).toBe(503);
 expect((await handleMonitoringRead(new Request(origin+"?limit=101",{headers:{cookie}}),d)).status).toBe(400);
 expect((await handleMonitoringRead(new Request(origin+"?includeSecrets=true",{headers:{cookie}}),d)).status).toBe(400);
});

import {resolveAdminAccess} from "../../../src/server/admin/auth-access";
it("admin configuration never permits password-only on any deployed runtime",()=>{
 const preview={VERCEL_ENV:"preview",VERCEL_GIT_COMMIT_REF:"claude/nazir-integration",NAZIR_RUNTIME_ENV:"test"};
 expect(resolveAdminAccess(preview,true)).toBe(false);
 expect(resolveAdminAccess({...preview,NAZIR_ADMIN_STRICT_MFA:"true"},true)).toBe("MFA_REQUIRED");
 expect(resolveAdminAccess({...preview,NAZIR_ADMIN_STRICT_MFA:"true"},false)).toBe(false);
 expect(resolveAdminAccess({...preview,VERCEL_GIT_COMMIT_REF:"unapproved",NAZIR_ADMIN_STRICT_MFA:"true"},true)).toBe(false);
 expect(resolveAdminAccess({...preview,VERCEL_ENV:"production",NAZIR_ADMIN_STRICT_MFA:"true"},true)).toBe(false);
 expect(resolveAdminAccess({NAZIR_RUNTIME_ENV:"local"},false)).toBe(true);
});

it('passwordless email code cannot enter the password or TOTP route or bypass disabled preview gate',async()=>{
 expect((await handleAdminLogin(request({email:body.email,emailCode:'123456'}),deps())).status).toBe(503);
 expect((await handleAdminLogin(request({...body,emailCode:'123456'}),deps())).status).toBe(400);
 expect((await handleAdminLogin(request({email:body.email}),deps())).status).toBe(400);
});

import {handleAdminDeviceSessions,handleAdminReauth} from '../../../src/server/admin/session-route';
it('rejects unsupported remember option, session injection and cross-origin reauthentication',async()=>{
 expect((await handleAdminLogin(request({...body,remember:true}),deps())).status).toBe(400);
 expect((await handleAdminLogin(request({email:body.email,emailCode:'123456',remember:'true'}),deps())).status).toBe(400);
 const cookie=`__Host-nz_bind=${binding}; __Host-nz_admin=${newAdminToken()}`;
 expect((await handleAdminDeviceSessions(request({sessionId:null},{cookie,origin:'https://evil.example'}),deps())).status).toBe(403);
 expect((await handleAdminDeviceSessions(request({sessionId:null,adminId:'other'},{cookie}),deps())).status).toBe(400);
 const strict=deps({allowPasswordOnly:'MFA_REQUIRED'});
 expect((await handleAdminReauth(request({action:'send'},{cookie,origin:'https://evil.example'}),strict)).status).toBe(403);
 expect((await handleAdminReauth(request({action:'verify',code:'123456',email:'other@example.test'},{cookie}),strict)).status).toBe(400);
});
