/** Admin session persistence. All writes and corresponding audit events are atomic. */
import type { SqlExecutor, TxRunner } from '../db/sql';
import { adminTokenHash, newAdminToken, verifyAdminPassword } from './credentials';
import { ADMIN_IDLE_MS, ADMIN_ABSOLUTE_MS, ADMIN_REMEMBER_IDLE_MS, ADMIN_REMEMBER_ABSOLUTE_MS, freshEmailProof, sensitiveWindow, adminCan, nextIdleExpiry, type AdminRole } from './session-policy';
import { auditAdminAuth } from './audit';
import { consumeAdminTotp } from './mfa-counter';
import type {AdminAccess} from './auth-access';
import { previewEmailOtpForAccount, eligibleEmailAccount, matchesPreviewEmail, previewEmailActionAllowed, emailOtpDigest, type PreviewEmailOtpConfig } from './preview-email-otp';
import { timingSafeEqual, randomInt } from 'node:crypto';
interface AdminRow { id: string; email: string; name: string; role: string; is_active: boolean; password_hash: string; mfa_secret_encrypted: string | null }
interface SessionRow { id: string; admin_id: string; status: string; idle_ms: unknown; absolute_ms: unknown; mfa_verified_at: unknown; remembered?: boolean; verified_ms?: unknown }
export interface AdminPrincipal { id: string; email: string; name: string; role: AdminRole; sessionId: string }
export class AdminReauthRequired extends Error { constructor() { super('Fresh administrator email proof required'); this.name='AdminReauthRequired'; } }
export class AdminPermissionDenied extends Error { constructor() { super('Admin permission denied'); this.name = 'AdminPermissionDenied'; } }
export interface AdminAuthDeps { tx: TxRunner; /** Must enforce a shared limiter before any credential lookup. */ limitLogin: (email: string) => Promise<void>; /** App always supplies independent OTP limiter; optional only for isolated injected tests. */ limitMfa?: (email: string)=>Promise<void>; /** Legacy field: true = development-only password bootstrap, false = disabled, MFA_REQUIRED = strict authentication. */ allowPasswordOnly: AdminAccess; /** Local/test only until runtime MFA activation is approved. */ mfaKey?: Buffer }
function enabled(a: AdminRow | undefined): a is AdminRow & {role: AdminRole} { return !!a && a.is_active && (a.role === 'STAFF' || a.role === 'SUPER_ADMIN'); }
function principal(a: AdminRow & {role: AdminRole}, sessionId: string): AdminPrincipal { return {id:a.id,email:a.email,name:a.name,role:a.role,sessionId}; }
const columns = 'id, email, name, role, is_active, password_hash, mfa_secret_encrypted';
async function clock(tx: SqlExecutor): Promise<number> { const rows = await tx<{ms: unknown}>(`SELECT floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint AS ms`, []); const now=Number(rows[0]?.ms); if (!Number.isSafeInteger(now)) throw new Error('Invalid DB clock'); return now; }
function tokenHash(token: string | null): string | null { return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? adminTokenHash(token) : null; }
export async function loginAdmin(deps: AdminAuthDeps, email: string, password: string | null, previousToken: string | null, mfaCode?: string, emailProof?: {code:string;binding:string;config:PreviewEmailOtpConfig}, options:{remember?:boolean;userAgent?:string|null}={}): Promise<{token:string; admin:AdminPrincipal; maxAgeSeconds:number} | null> {
  if (deps.allowPasswordOnly!==true&&deps.allowPasswordOnly!=='MFA_REQUIRED') throw new Error('Admin MFA policy not enabled');
  const loginEmail=emailProof&&matchesPreviewEmail(email,emailProof.config)?emailProof.config.account:email.toLowerCase();
  await deps.limitLogin(loginEmail);
  if(emailProof && (password!==null || mfaCode!==undefined || deps.allowPasswordOnly!=='MFA_REQUIRED' || !deps.mfaKey || !deps.limitMfa))return null;
  if(mfaCode!==undefined || emailProof)await deps.limitMfa?.(loginEmail);
  if(emailProof&&!matchesPreviewEmail(email,emailProof.config))return null;
  const accountEmail=emailProof?emailProof.config.account:email;
  const candidate = await deps.tx(async tx => (await tx<AdminRow>(`SELECT ${columns} FROM admins WHERE email = $1`, [accountEmail]))[0]);
  const valid = emailProof?!!candidate&&eligibleEmailAccount(candidate,emailProof.config):await verifyAdminPassword(password, candidate?.password_hash ?? null);
  if (!valid || !enabled(candidate)) return null;
  // Never extend password/TOTP-only or development sessions: the reauth flow uses email proof.
  const remembered=!!emailProof && options.remember===true;
  const idleMs=remembered?ADMIN_REMEMBER_IDLE_MS:ADMIN_IDLE_MS;
  const absoluteMs=remembered?ADMIN_REMEMBER_ABSOLUTE_MS:ADMIN_ABSOLUTE_MS;
  const userAgent=(options.userAgent??'').replace(/[\x00-\x1f\x7f]/g,'').slice(0,512)||null;
  const token = newAdminToken();
  const hash = adminTokenHash(token);
  return deps.tx(async tx => {
    const a = (await tx<AdminRow>(`SELECT ${columns} FROM admins WHERE id = $1::uuid FOR UPDATE`, [candidate.id]))[0];
    if (!enabled(a) || a.password_hash !== candidate.password_hash || a.email !== accountEmail || a.mfa_secret_encrypted !== candidate.mfa_secret_encrypted) return null;
    const now = await clock(tx);
    const enrolled = a.mfa_secret_encrypted !== null;
    if(deps.allowPasswordOnly==='MFA_REQUIRED'&&!enrolled&&!emailProof?.config.managed)return null;
    if(emailProof){
      if(!deps.mfaKey || !eligibleEmailAccount(a,emailProof.config) || !/^[0-9]{6}$/.test(emailProof.code))return null;
      const [challenge]=await tx<{preview_email_otp_hash:string|null;valid:boolean}>(`SELECT preview_email_otp_hash, preview_email_otp_sent_at > clock_timestamp()-interval '5 minutes' AS valid FROM admins WHERE id=$1::uuid`,[a.id]);
      const digest=emailOtpDigest(deps.mfaKey,a,emailProof.config,emailProof.binding,emailProof.code);
      if(!challenge?.valid || !challenge.preview_email_otp_hash || !/^[a-f0-9]{64}$/.test(challenge.preview_email_otp_hash) ||
        !timingSafeEqual(Buffer.from(challenge.preview_email_otp_hash,'hex'),Buffer.from(digest,'hex')))return null;
      await tx(`UPDATE admins SET preview_email_otp_hash=NULL WHERE id=$1::uuid RETURNING id`,[a.id]);
    } else if (enrolled) {
      if (!deps.mfaKey || !await consumeAdminTotp(tx,a.id,deps.mfaKey,mfaCode,now)) return null;
    } else if (mfaCode !== undefined) return null;
    const previous = tokenHash(previousToken);
    if (previous) {
      const revoked = await tx<{id:string}>(`UPDATE admin_sessions SET status='REVOKED', revoked_at=to_timestamp($3::double precision / 1000) WHERE admin_id=$1::uuid AND token_hash=$2 AND status='ACTIVE' RETURNING id`, [a.id,previous,now]);
      for (const s of revoked) await auditAdminAuth(tx,a.id,s.id,'ADMIN_LOGOUT');
    }
    const [s] = emailProof
      ? await tx<{id:string}>(`INSERT INTO admin_sessions (admin_id,token_hash,status,idle_expires_at,absolute_expires_at,preview_email_verified_at,user_agent,created_at,last_used_at) VALUES ($1::uuid,$2,'ACTIVE',to_timestamp($3::double precision / 1000),to_timestamp($4::double precision / 1000),to_timestamp($5::double precision / 1000),$6,to_timestamp($5::double precision / 1000),to_timestamp($5::double precision / 1000)) RETURNING id`, [a.id,hash,now+idleMs,now+absoluteMs,now,userAgent])
      : await tx<{id:string}>(`INSERT INTO admin_sessions (admin_id,token_hash,status,idle_expires_at,absolute_expires_at,mfa_verified_at,user_agent,created_at,last_used_at) VALUES ($1::uuid,$2,'ACTIVE',to_timestamp($3::double precision / 1000),to_timestamp($4::double precision / 1000),to_timestamp($5::double precision / 1000),$6,to_timestamp($7::double precision / 1000),to_timestamp($7::double precision / 1000)) RETURNING id`, [a.id,hash,now+idleMs,now+absoluteMs,enrolled?now:null,userAgent,now]);
    await tx(`UPDATE admins SET last_login_at=to_timestamp($2::double precision / 1000), updated_at=to_timestamp($2::double precision / 1000) WHERE id=$1::uuid RETURNING id`, [a.id,now]);
    await auditAdminAuth(tx,a.id,s.id,'ADMIN_LOGIN');
    return {token,admin:principal(a,s.id),maxAgeSeconds:absoluteMs/1000};
  });
}
/** Lock admin before session; call inside the same transaction as protected mutations. */
export async function requireAdminInTx(tx: SqlExecutor, token: string | null, action: string, allowPasswordOnly: AdminAccess, requireMfa=false): Promise<AdminPrincipal | null> {
  const hash=tokenHash(token); if (!hash || (allowPasswordOnly!==true&&allowPasswordOnly!=='MFA_REQUIRED')) return null;
  const [owner]=await tx<{admin_id:string}>(`SELECT admin_id FROM admin_sessions WHERE token_hash=$1`,[hash]); if (!owner) return null;
  const [a]=await tx<AdminRow>(`SELECT ${columns} FROM admins WHERE id=$1::uuid FOR UPDATE`,[owner.admin_id]);
  if (!enabled(a)) return null;
  const [s]=await tx<SessionRow>(`SELECT id,admin_id,status,floor(extract(epoch FROM idle_expires_at)*1000)::bigint AS idle_ms,floor(extract(epoch FROM absolute_expires_at)*1000)::bigint AS absolute_ms,mfa_verified_at,
    (preview_email_verified_at IS NOT NULL AND absolute_expires_at > created_at + interval '1 day') AS remembered,
    floor(extract(epoch FROM preview_email_verified_at)*1000)::bigint AS verified_ms FROM admin_sessions WHERE admin_id=$1::uuid AND token_hash=$2 FOR UPDATE`,[a.id,hash]);
  if(!s)return null;
  const now=await clock(tx);
  const expiry=nextIdleExpiry({activeAdmin:true,role:a.role,status:s.status,idleExpiresAt:Number(s.idle_ms),absoluteExpiresAt:Number(s.absolute_ms),remembered:s.remembered===true},now);
  if (expiry===null) return null;
  if((a.mfa_secret_encrypted !== null) !== (s.mfa_verified_at != null) || (requireMfa||allowPasswordOnly==='MFA_REQUIRED') && s.mfa_verified_at == null){
    const config=previewEmailOtpForAccount(process.env,a.email);
    // Email proof is intentionally NOT a TOTP proof. An explicit rehearsal-only policy permits selected test actions.
    if(allowPasswordOnly!=='MFA_REQUIRED' || s.mfa_verified_at!=null || !config || !eligibleEmailAccount(a,config))return null;
    const [proof]=await tx<{verified:boolean}>(`SELECT preview_email_verified_at IS NOT NULL AS verified FROM admin_sessions WHERE id=$1::uuid`,[s.id]);
    if(!proof?.verified)return null;
    if(!previewEmailActionAllowed(config,a.role,action,requireMfa)){
      if(config.protectedQa)throw new AdminPermissionDenied();
      return null;
    }
  }
  if (!adminCan(a.role,action)) throw new AdminPermissionDenied();
  const freshness=sensitiveWindow(action);
  if(s.remembered===true && freshness!==null && !freshEmailProof(s.verified_ms==null?null:Number(s.verified_ms),now,freshness))throw new AdminReauthRequired();
  await tx(`UPDATE admin_sessions SET idle_expires_at=to_timestamp($2::double precision / 1000),last_used_at=to_timestamp($3::double precision / 1000) WHERE id=$1::uuid RETURNING id`,[s.id,expiry,now]);
  return principal(a,s.id);
}
/** Caller has already locked and authenticated this session in the same transaction. */
export async function requireFreshRememberedAdmin(tx:SqlExecutor,admin:AdminPrincipal,maxAge:number):Promise<void>{
  const [row]=await tx<{remembered:boolean;fresh:boolean}>(`SELECT
    (preview_email_verified_at IS NOT NULL AND absolute_expires_at>created_at+interval '1 day') AS remembered,
    (preview_email_verified_at<=clock_timestamp() AND preview_email_verified_at>clock_timestamp()-($2::bigint * interval '1 millisecond')) AS fresh
    FROM admin_sessions WHERE id=$1::uuid AND admin_id=$3::uuid`,[admin.sessionId,maxAge,admin.id]);
  if(row?.remembered && !row.fresh)throw new AdminReauthRequired();
}
export async function logoutAdmin(txRunner: TxRunner, token: string | null): Promise<void> {
  const hash=tokenHash(token); if (!hash) return;
  await txRunner(async tx=>{
    const [owner]=await tx<{admin_id:string}>(`SELECT admin_id FROM admin_sessions WHERE token_hash=$1`,[hash]); if (!owner) return;
    await tx(`SELECT id FROM admins WHERE id=$1::uuid FOR UPDATE`,[owner.admin_id]);
    const rows=await tx<{id:string}>(`UPDATE admin_sessions SET status='REVOKED',revoked_at=clock_timestamp() WHERE admin_id=$1::uuid AND token_hash=$2 AND status='ACTIVE' RETURNING id`,[owner.admin_id,hash]);
    for(const s of rows) await auditAdminAuth(tx,owner.admin_id,s.id,'ADMIN_LOGOUT');
  });
}

/** One challenge per approved STAFF account; account lock serializes sends and consumption. */
export async function issuePreviewEmailOtp(deps:AdminAuthDeps,email:string,binding:string,config:PreviewEmailOtpConfig,send:(recipient:string,code:string)=>Promise<void>):Promise<boolean>{
  if(deps.allowPasswordOnly!=='MFA_REQUIRED'||!deps.mfaKey||!deps.limitMfa)return false;
  const loginEmail=matchesPreviewEmail(email,config)?config.account:email.toLowerCase();
  await deps.limitLogin(loginEmail); await deps.limitMfa(loginEmail);
  if(!matchesPreviewEmail(email,config))return false;
  const candidate=await deps.tx(async tx=>(await tx<AdminRow>(`SELECT ${columns} FROM admins WHERE email=$1`,[config.account]))[0]);
  if(!enabled(candidate)||!eligibleEmailAccount(candidate,config))return false;
  const key=deps.mfaKey;
  const code=config.stagingQa?process.env.NAZIR_STAGING_OTP??'':String(randomInt(0,1000000)).padStart(6,'0');
  const issued=await deps.tx(async tx=>{
    const [a]=await tx<AdminRow>(`SELECT ${columns} FROM admins WHERE id=$1::uuid FOR UPDATE`,[candidate.id]);
    if(!enabled(a)||!eligibleEmailAccount(a,config)||a.password_hash!==candidate.password_hash||a.mfa_secret_encrypted!==candidate.mfa_secret_encrypted)return false;
    const hash=emailOtpDigest(key,a,config,binding,code);
    return (await tx(`UPDATE admins SET preview_email_otp_hash=$2,preview_email_otp_sent_at=clock_timestamp() WHERE id=$1::uuid AND (preview_email_otp_sent_at IS NULL OR preview_email_otp_sent_at<=clock_timestamp()-interval '60 seconds') RETURNING id`,[a.id,hash])).length===1;
  });
  if(!issued)return false;
  await send(config.recipient,code); // no secret/code logs; failure keeps the resend cooldown and never creates a session
  return true;
}

/** List only live sessions of the authenticated account; no tokens, raw UA or IP leave the server. */
export interface AdminDeviceSession {id:string;device:string;current:boolean;remembered:boolean;lastUsedAt:string;expiresAt:string}
export function adminDeviceLabel(ua:string|null):string {
  if(!ua)return '알 수 없는 기기';
  const device=/iPhone/i.test(ua)?'iPhone':/iPad/i.test(ua)||/Macintosh.*Mobile/i.test(ua)?'iPad':/Android/i.test(ua)?'Android':/Windows/i.test(ua)?'Windows':/Macintosh|Mac OS/i.test(ua)?'Mac':/Linux/i.test(ua)?'Linux':'알 수 없는 기기';
  const browser=/Edg(?:e|A|iOS)?\//i.test(ua)?'Edge':/SamsungBrowser/i.test(ua)?'Samsung Internet':/CriOS|Chrome|Chromium/i.test(ua)?'Chrome':/FxiOS|Firefox/i.test(ua)?'Firefox':/Safari/i.test(ua)?'Safari':'브라우저';
  return device+' · '+browser;
}
export async function listAdminDeviceSessions(tx:SqlExecutor,actor:AdminPrincipal):Promise<AdminDeviceSession[]>{
  const rows=await tx<{id:string;user_agent:string|null;remembered:boolean;last_used:Date;expires:Date}>(`SELECT id,user_agent,
    (preview_email_verified_at IS NOT NULL AND absolute_expires_at>created_at+interval '1 day') AS remembered,
    coalesce(last_used_at,created_at) AS last_used,least(idle_expires_at,absolute_expires_at) AS expires
    FROM admin_sessions WHERE admin_id=$1::uuid AND status='ACTIVE' AND idle_expires_at>clock_timestamp() AND absolute_expires_at>clock_timestamp()
    ORDER BY (id=$2::uuid) DESC,coalesce(last_used_at,created_at) DESC,id`,[actor.id,actor.sessionId]);
  return rows.map(s=>({id:s.id,device:adminDeviceLabel(s.user_agent),current:s.id===actor.sessionId,remembered:s.remembered,lastUsedAt:new Date(s.last_used).toISOString(),expiresAt:new Date(s.expires).toISOString()}));
}
export async function revokeOtherAdminSessions(tx:SqlExecutor,actor:AdminPrincipal,target:string|null):Promise<number>{
  // Only the caller's own sessions, never the current session or another administrator's.
  const rows=await tx<{id:string}>(`UPDATE admin_sessions SET status='REVOKED',revoked_at=clock_timestamp()
    WHERE admin_id=$1::uuid AND id<>$2::uuid AND ($3::uuid IS NULL OR id=$3::uuid) AND status='ACTIVE' RETURNING id`,[actor.id,actor.sessionId,target]);
  for(const s of rows)await auditAdminAuth(tx,actor.id,s.id,'ADMIN_LOGOUT');
  return rows.length;
}
export type ReauthInput={action:'send'}|{action:'verify';code:string};
export type ReauthResult={sent:true}|{token:string;maxAgeSeconds:number}|{cooldown:true};
/** Real email proof, session-scoped and one-use. Login challenges are purpose-separated.
 * Rotating the token on success invalidates a previously stolen token without extending the original lifetime.
 */
export async function reauthenticateAdmin(deps:AdminAuthDeps,sessionToken:string,binding:string,input:ReauthInput,send:(config:PreviewEmailOtpConfig,recipient:string,code:string)=>Promise<void>):Promise<ReauthResult|null>{
  if(deps.allowPasswordOnly!=='MFA_REQUIRED'||!deps.mfaKey||!deps.limitMfa)return null;
  const actor=await deps.tx(tx=>requireAdminInTx(tx,sessionToken,'READ',deps.allowPasswordOnly));
  if(!actor)return null;
  const config=previewEmailOtpForAccount(process.env,actor.email);
  if(!config)return null;
  await deps.limitLogin(actor.email);await deps.limitMfa(actor.email);
  const key=deps.mfaKey;
  const code=input.action==='send'?(config.stagingQa?process.env.NAZIR_STAGING_OTP??'':String(randomInt(0,1000000)).padStart(6,'0')):input.code;
  if(!/^\d{6}$/.test(code))return null;
  const result=await deps.tx(async tx=>{
    const current=await requireAdminInTx(tx,sessionToken,'READ',deps.allowPasswordOnly);
    if(!current||current.id!==actor.id||current.sessionId!==actor.sessionId||current.email!==config.account)return null;
    const [a]=await tx<AdminRow>(`SELECT ${columns} FROM admins WHERE id=$1::uuid FOR UPDATE`,[current.id]);
    if(!enabled(a)||!eligibleEmailAccount(a,config))return null;
    const [s]=await tx<{email_proof:boolean;absolute_ms:unknown}>(`SELECT preview_email_verified_at IS NOT NULL AS email_proof,
      floor(extract(epoch FROM absolute_expires_at)*1000)::bigint AS absolute_ms FROM admin_sessions WHERE id=$1::uuid AND admin_id=$2::uuid FOR UPDATE`,[current.sessionId,current.id]);
    if(!s?.email_proof)return null;
    const digest=emailOtpDigest(key,a,config,binding,code,current.sessionId);
    if(input.action==='send'){
      const issued=await tx(`UPDATE admins SET preview_email_otp_hash=$2,preview_email_otp_sent_at=clock_timestamp() WHERE id=$1::uuid AND (preview_email_otp_sent_at IS NULL OR preview_email_otp_sent_at<=clock_timestamp()-interval '60 seconds') RETURNING id`,[a.id,digest]);
      return issued.length===1?{sent:true as const}:{cooldown:true as const};
    }
    const [challenge]=await tx<{preview_email_otp_hash:string|null;valid:boolean}>(`SELECT preview_email_otp_hash,preview_email_otp_sent_at>clock_timestamp()-interval '5 minutes' AS valid FROM admins WHERE id=$1::uuid`,[a.id]);
    if(!challenge?.valid||!challenge.preview_email_otp_hash||! /^[a-f0-9]{64}$/.test(challenge.preview_email_otp_hash)||
      !timingSafeEqual(Buffer.from(challenge.preview_email_otp_hash,'hex'),Buffer.from(digest,'hex')))return null;
    const now=await clock(tx);
    const remaining=Math.floor((Number(s.absolute_ms)-now)/1000);
    if(!Number.isSafeInteger(remaining)||remaining<=0||remaining>ADMIN_REMEMBER_ABSOLUTE_MS/1000)return null;
    const newToken=newAdminToken();
    await tx(`UPDATE admins SET preview_email_otp_hash=NULL WHERE id=$1::uuid RETURNING id`,[a.id]);
    await tx(`UPDATE admin_sessions SET token_hash=$2,preview_email_verified_at=to_timestamp($3::double precision/1000) WHERE id=$1::uuid RETURNING id`,[current.sessionId,adminTokenHash(newToken),now]);
    await auditAdminAuth(tx,a.id,current.sessionId,'ADMIN_REAUTH');
    return {token:newToken,maxAgeSeconds:remaining};
  });
  if(result&&'sent' in result)await send(config,config.recipient,code);
  return result;
}
