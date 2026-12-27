import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it, vi } from 'vitest';
import { cloneTestDb, destroyTestDb, resolveTestServer, type TestDb } from '../schema/helpers/pg';
import type { SqlExecutor, TxRunner } from '../../../src/server/db/sql';
import { adminTokenHash, hashAdminPassword } from '../../../src/server/admin/credentials';
import { AdminPermissionDenied, AdminReauthRequired, issuePreviewEmailOtp, loginAdmin, logoutAdmin, requireAdminInTx, listAdminDeviceSessions, revokeOtherAdminSessions, reauthenticateAdmin } from '../../../src/server/admin/session-store';

let db: TestDb;
let passwordHash: string;
const password='admin-test-password';
beforeAll(async()=>{db=await cloneTestDb(resolveTestServer(),inject('templateDb'));passwordHash=await hashAdminPassword(password);});
afterAll(async()=>{if(db) await destroyTestDb(db);});
function runner(failAudit=false): TxRunner {
  return async fn=>{
    const client=await db.pool.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      const exec:SqlExecutor=async <T>(sql:string,params:unknown[]):Promise<T[]>=>{
        if(failAudit&&sql.includes('INSERT INTO admin_audit_logs')) await client.query('SELECT 1/0');
        return (await client.query(sql,params)).rows as T[];
      };
      const result=await fn(exec); await client.query('COMMIT');return result;
    } catch(error){await client.query('ROLLBACK');throw error;} finally{client.release();}
  };
}
async function account(role='STAFF',active=true){
  const id=randomUUID();const email=`${id}@example.test`;
  await db.query(`INSERT INTO admins(id,email,password_hash,name,role,is_active,updated_at) VALUES($1::uuid,$2,$3,'Test admin',$4,$5,now())`,[id,email,passwordHash,role,active]);
  return {id,email};
}
const deps=(tx=runner())=>({tx,allowPasswordOnly:true,limitLogin:async()=>{},limitAccountControl:async()=>{}});
async function sessionCount(id:string){return (await db.query<{n:number}>(`SELECT count(*)::int AS n FROM admin_sessions WHERE admin_id=$1::uuid`,[id])).rows[0].n;}
describe('administrator authentication — real PostgreSQL contract',()=>{
  it('creates session and audit atomically; persists no raw token',async()=>{
    const a=await account();const result=await loginAdmin(deps(),a.email,password,null);expect(result).not.toBeNull();
    const s=(await db.query<{token_hash:string;status:string}>(`SELECT token_hash,status FROM admin_sessions WHERE admin_id=$1::uuid`,[a.id])).rows[0];
    expect(s.token_hash).toBe(adminTokenHash(result!.token));expect(s.status).toBe('ACTIVE');
    expect((await db.query(`SELECT id FROM admin_audit_logs WHERE admin_id=$1::uuid AND action='ADMIN_LOGIN' AND target_id=$2::uuid`,[a.id,result!.admin.sessionId])).rowCount).toBe(1);
  });
  it('rejects wrong passwords and inactive accounts without creating a session',async()=>{
    const a=await account();const inactive=await account('STAFF',false);
    expect(await loginAdmin(deps(),a.email,'wrong',null)).toBeNull();expect(await loginAdmin(deps(),inactive.email,password,null)).toBeNull();
    expect(await sessionCount(a.id)).toBe(0);expect(await sessionCount(inactive.id)).toBe(0);
  });
  it('rotates the presented session and makes logout idempotent',async()=>{
    const a=await account();const first=(await loginAdmin(deps(),a.email,password,null))!;const next=(await loginAdmin(deps(),a.email,password,first.token))!;
    expect(first.token).not.toBe(next.token);expect(await runner()(tx=>requireAdminInTx(tx,first.token,'READ',true))).toBeNull();
    expect(await runner()(tx=>requireAdminInTx(tx,next.token,'READ',true))).not.toBeNull();
    await logoutAdmin(runner(),next.token);await logoutAdmin(runner(),next.token);
    expect(await runner()(tx=>requireAdminInTx(tx,next.token,'READ',true))).toBeNull();
    expect((await db.query(`SELECT id FROM admin_audit_logs WHERE target_id=$1::uuid AND action='ADMIN_LOGOUT'`,[next.admin.sessionId])).rowCount).toBe(1);
  });
  it('denies elevated STAFF action and inactive account despite an existing token',async()=>{
    const a=await account();const s=(await loginAdmin(deps(),a.email,password,null))!;
    await expect(runner()(tx=>requireAdminInTx(tx,s.token,'REVIEW_WITH_EVIDENCE',true))).rejects.toBeInstanceOf(AdminPermissionDenied);
    await db.query(`UPDATE admins SET is_active=false WHERE id=$1::uuid`,[a.id]);
    expect(await runner()(tx=>requireAdminInTx(tx,s.token,'READ',true))).toBeNull();
  });
  it('never extends idle expiration beyond absolute expiration',async()=>{
    const a=await account();const s=(await loginAdmin(deps(),a.email,password,null))!;
    await db.query(`UPDATE admin_sessions SET idle_expires_at=now()+interval '20 seconds',absolute_expires_at=now()+interval '30 seconds' WHERE id=$1::uuid`,[s.admin.sessionId]);
    expect(await runner()(tx=>requireAdminInTx(tx,s.token,'READ',true))).not.toBeNull();
    expect((await db.query<{capped:boolean}>(`SELECT idle_expires_at <= absolute_expires_at AND idle_expires_at > now() AS capped FROM admin_sessions WHERE id=$1::uuid`,[s.admin.sessionId])).rows[0].capped).toBe(true);
  });
  it('rolls back session and last_login_at when audit INSERT fails',async()=>{
    const a=await account();await expect(loginAdmin(deps(runner(true)),a.email,password,null)).rejects.toThrow();
    expect(await sessionCount(a.id)).toBe(0);
    expect((await db.query<{last_login_at:unknown}>(`SELECT last_login_at FROM admins WHERE id=$1::uuid`,[a.id])).rows[0].last_login_at).toBeNull();
  });
});

import {consumeAdminTotp} from '../../../src/server/admin/mfa-counter';
import {encryptMfaSecret} from '../../../src/server/admin/mfa-secret';
import {totpAtCounter} from '../../../src/server/admin/totp';
import {randomBytes} from 'node:crypto';
it('consumes an MFA counter exactly once across concurrent transactions and rolls back on failure',async()=>{
 const a=await account(),key=randomBytes(32),secret=randomBytes(20),now=Date.now(),counter=Math.floor(now/30000);
 await db.query('UPDATE admins SET mfa_secret_encrypted=$2 WHERE id=$1',[a.id,encryptMfaSecret(key,a.id,secret)]);
 const code=totpAtCounter(secret,counter);
 await expect(runner()(async tx=>{expect(await consumeAdminTotp(tx,a.id,key,code,now)).toBe(true);throw new Error('rollback');})).rejects.toThrow('rollback');
 const results=await Promise.all([1,2].map(()=>runner()(tx=>consumeAdminTotp(tx,a.id,key,code,now))));
 expect(results.sort()).toEqual([false,true]);
 expect(await runner()(tx=>consumeAdminTotp(tx,a.id,key,code,now))).toBe(false);
});

it('enforces MFA counter database constraints',async()=>{const a=await account();await expect(db.query('UPDATE admins SET mfa_last_counter=1 WHERE id=$1',[a.id])).rejects.toMatchObject({code:'23514'});await expect(db.query("UPDATE admins SET mfa_secret_encrypted='test',mfa_last_counter=-1 WHERE id=$1",[a.id])).rejects.toMatchObject({code:'23514'});});


describe('MFA login integration (local/test gate only)',()=>{
 async function enrolled(){
  const a=await account(),key=randomBytes(32),secret=randomBytes(20);
  await db.query('UPDATE admins SET mfa_secret_encrypted=$2 WHERE id=$1',[a.id,encryptMfaSecret(key,a.id,secret)]);
  const now=(await db.query<{ms:string}>(`SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS ms`)).rows[0].ms;
  return {a,key,code:totpAtCounter(secret,Math.floor(Number(now)/30000))};
 }
 it('requires the encrypted secret and consumes the code with session and audit atomically',async()=>{
  const {a,key,code}=await enrolled();
  expect(await loginAdmin(deps(),a.email,password,null,code)).toBeNull();
  expect(await loginAdmin({...deps(),mfaKey:key},a.email,password,null)).toBeNull();
  expect(await loginAdmin({...deps(),mfaKey:key},a.email,'wrong',null,code)).toBeNull();
  await expect(loginAdmin({...deps(runner(true)),mfaKey:key},a.email,password,null,code)).rejects.toThrow();
  expect(await sessionCount(a.id)).toBe(0);
  expect((await db.query<{mfa_last_counter:unknown}>('SELECT mfa_last_counter FROM admins WHERE id=$1',[a.id])).rows[0].mfa_last_counter).toBeNull();
  const results=await Promise.all([1,2].map(()=>loginAdmin({...deps(),mfaKey:key},a.email,password,null,code)));
  expect(results.filter(Boolean)).toHaveLength(1);
  const result=results.find(Boolean)!;
  expect(await sessionCount(a.id)).toBe(1);
  expect((await db.query<{mfa_verified_at:unknown}>('SELECT mfa_verified_at FROM admin_sessions WHERE id=$1',[result.admin.sessionId])).rows[0].mfa_verified_at).not.toBeNull();
  expect(await runner()(tx=>requireAdminInTx(tx,result.token,'READ',true))).not.toBeNull();
  expect(await runner()(tx=>requireAdminInTx(tx,result.token,'READ',false))).toBeNull();
  expect(await loginAdmin({...deps(),mfaKey:key},a.email,password,null,code)).toBeNull();
 });
 it('invalidates a password-only session when the account becomes enrolled',async()=>{
  const a=await account(),session=(await loginAdmin(deps(),a.email,password,null))!;
  await db.query('UPDATE admins SET mfa_secret_encrypted=$2 WHERE id=$1',[a.id,encryptMfaSecret(randomBytes(32),a.id,randomBytes(20))]);
  expect(await runner()(tx=>requireAdminInTx(tx,session.token,'READ',true))).toBeNull();
 });
});

import {enrollOrRotateAdminMfa} from '../../../src/server/admin/mfa-lifecycle';
describe('internal MFA enrollment and rotation',()=>{
 async function dbCounter(){return Math.floor(Number((await db.query<{ms:string}>('SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS ms')).rows[0].ms)/30000);}
 it('requires password and fresh new-secret proof, revokes all sessions, and consumes enrollment code',async()=>{
  const a=await account(),key=randomBytes(32),secret=randomBytes(20),counter=await dbCounter();
  const one=(await loginAdmin(deps(),a.email,password,null))!,two=(await loginAdmin(deps(),a.email,password,null))!;
  const input={password,newSecret:secret,newCode:totpAtCounter(secret,counter)};
  const d={...deps(),mfaKey:key};
  expect(await enrollOrRotateAdminMfa(d,one.token,{...input,password:'wrong'})).toBe(false);
  expect(await enrollOrRotateAdminMfa(d,one.token,{...input,newCode:'bad'})).toBe(false);
  expect(await enrollOrRotateAdminMfa(d,one.token,input)).toBe(true);
  expect(await runner()(q=>requireAdminInTx(q,one.token,'READ',true))).toBeNull();
  expect(await runner()(q=>requireAdminInTx(q,two.token,'READ',true))).toBeNull();
  expect(await loginAdmin(d,a.email,password,null,input.newCode)).toBeNull();
  expect((await db.query("SELECT id FROM admin_audit_logs WHERE admin_id=$1 AND action='ADMIN_MFA_ENROLL'",[a.id])).rowCount).toBe(1);
 });
 it('rotates only with old and new proof and invalidates existing MFA sessions',async()=>{
  const a=await account(),key=randomBytes(32),old=randomBytes(20),next=randomBytes(20),counter=await dbCounter();
  await db.query('UPDATE admins SET mfa_secret_encrypted=$2 WHERE id=$1',[a.id,encryptMfaSecret(key,a.id,old)]);
  const d={...deps(),mfaKey:key};
  const session=(await loginAdmin(d,a.email,password,null,totpAtCounter(old,counter-1)))!;
  const input={password,newSecret:next,newCode:totpAtCounter(next,counter),currentCode:totpAtCounter(old,counter)};
  expect(await enrollOrRotateAdminMfa(d,session.token,{...input,currentCode:'bad'})).toBe(false);
  expect(await enrollOrRotateAdminMfa(d,session.token,input)).toBe(true);
  expect(await runner()(q=>requireAdminInTx(q,session.token,'READ',true))).toBeNull();
  expect(await loginAdmin(d,a.email,password,null,input.newCode)).toBeNull();
  expect((await db.query("SELECT id FROM admin_audit_logs WHERE admin_id=$1 AND action='ADMIN_MFA_ROTATE'",[a.id])).rowCount).toBe(1);
 });
 it('rolls back new credentials and revocation on audit failure',async()=>{
  const a=await account(),key=randomBytes(32),secret=randomBytes(20),session=(await loginAdmin(deps(),a.email,password,null))!;
  await expect(enrollOrRotateAdminMfa({...deps(runner(true)),mfaKey:key},session.token,{password,newSecret:secret,newCode:totpAtCounter(secret,await dbCounter())})).rejects.toThrow();
  expect((await db.query<{mfa_secret_encrypted:unknown}>('SELECT mfa_secret_encrypted FROM admins WHERE id=$1',[a.id])).rows[0].mfa_secret_encrypted).toBeNull();
  expect(await runner()(q=>requireAdminInTx(q,session.token,'READ',true))).not.toBeNull();
 });
});

import {beginMfaEnrollment,finishMfaEnrollment,base32Secret} from "../../../src/server/admin/mfa-enrollment";
function decodeSecret(base32:string){
 const alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";let bits=0,value=0;const bytes:number[]=[];
 for(const c of base32){value=(value<<5)|alphabet.indexOf(c);bits+=5;if(bits>=8){bytes.push((value>>>(bits-8))&255);bits-=8;}}
 return Buffer.from(bytes);
}
it("server-generated MFA enrollment challenge is bound to session, rejects tampering and revokes sessions",async()=>{
 const a=await account(),key=randomBytes(32),d={...deps(),mfaKey:key};
 const first=(await loginAdmin(d,a.email,password,null))!,second=(await loginAdmin(d,a.email,password,null))!;
 expect(await beginMfaEnrollment(d,first.token,"wrong")).toBeNull();
 const challenge=(await beginMfaEnrollment(d,first.token,password))!;
 expect(challenge.secret).toMatch(/^[A-Z2-7]{32}$/);
 const secret=decodeSecret(challenge.secret);expect(base32Secret(secret)).toBe(challenge.secret);
 const [{ms}]=(await db.query<{ms:string}>("SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS ms")).rows;
 const input={password,challenge:challenge.challenge,newCode:totpAtCounter(secret,Math.floor(Number(ms)/30000))};
 expect(await finishMfaEnrollment(d,second.token,input)).toBe(false);
 const tampered=challenge.challenge.slice(0,20)+(challenge.challenge[20]==="A"?"B":"A")+challenge.challenge.slice(21);
 expect(await finishMfaEnrollment(d,first.token,{...input,challenge:tampered})).toBe(false);
 expect(await finishMfaEnrollment(d,first.token,input)).toBe(true);
 expect(await finishMfaEnrollment(d,first.token,input)).toBe(false);
 expect(await runner()(q=>requireAdminInTx(q,second.token,"READ",true))).toBeNull();
 const stored=(await db.query<{mfa_secret_encrypted:string}>("SELECT mfa_secret_encrypted FROM admins WHERE id=$1",[a.id])).rows[0].mfa_secret_encrypted;
 expect(stored).not.toContain(challenge.secret);
 expect(await loginAdmin(d,a.email,password,null,input.newCode)).toBeNull();
});

import {revealOrderPii} from "../../../src/server/admin/pii-reveal";
import {encryptPii} from "../../../src/server/lib/crypto/pii";
import {mkWorld,mkOrder} from "../schema/helpers/fixtures";
it("PII reveal requires MFA and SUPER_ADMIN and audits only field/reason before response",async()=>{
 const key=randomBytes(32),secret=randomBytes(20),ring={name:"NAZIR_PII_ENC",currentVersion:"v1",keys:new Map([["v1",randomBytes(32)]])};
 const w=await mkWorld(db),phone="01012345678",name="Synthetic Test";
 const order=await mkOrder(db,w.ref(w.u1,w.is1),{customer_name:encryptPii(ring,"orders.customer_name",name),customer_phone:encryptPii(ring,"orders.customer_phone",phone)});
 const superAdmin=await account("SUPER_ADMIN"),staff=await account("STAFF");
 const weak=(await loginAdmin(deps(),superAdmin.email,password,null))!;
 const input={field:"customerPhone",reason:"CUSTOMER_CONTACT"};
 expect(await revealOrderPii(deps(),weak.token,order.id,input,()=>ring)).toBeNull();
 async function enrolled(a:Awaited<ReturnType<typeof account>>){
  await db.query("UPDATE admins SET mfa_secret_encrypted=$2 WHERE id=$1",[a.id,encryptMfaSecret(key,a.id,secret)]);
  const [{ms}]=(await db.query<{ms:string}>("SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS ms")).rows;
  return (await loginAdmin({...deps(),mfaKey:key},a.email,password,null,totpAtCounter(secret,Math.floor(Number(ms)/30000))))!;
 }
 const staffSession=await enrolled(staff);
 await expect(revealOrderPii(deps(),staffSession.token,order.id,input,()=>ring)).rejects.toBeInstanceOf(AdminPermissionDenied);
 const strong=await enrolled(superAdmin);
 await expect(revealOrderPii(deps(runner(true)),strong.token,order.id,input,()=>ring)).rejects.toThrow();
 expect(await revealOrderPii(deps(),strong.token,order.id,input,()=>ring)).toEqual({field:"customerPhone",value:phone});
 const records=(await db.query("SELECT evidence_note,after_data FROM admin_audit_logs WHERE target_id=$1 AND action='PII_REVEAL'",[order.id])).rows;
 expect(records).toEqual([{evidence_note:"CUSTOMER_CONTACT",after_data:{field:"customerPhone"}}]);
 expect(JSON.stringify(records)).not.toContain(phone);
});

import {controlAdminAccount} from "../../../src/server/admin/account-control";
it("MFA super administrator can revoke departing staff atomically, without resetting credentials",async()=>{
 const a=await account("SUPER_ADMIN"),staff=await account("STAFF"),key=randomBytes(32),secret=randomBytes(20);
 const weak=(await loginAdmin(deps(),a.email,password,null))!;
 const staffSession=(await loginAdmin(deps(),staff.email,password,null))!;
 const input={action:"DEACTIVATE",reason:"STAFF_DEPARTURE"};
 expect(await controlAdminAccount(deps(),weak.token,staff.id,input)).toBeNull();
 await db.query("UPDATE admins SET mfa_secret_encrypted=$2 WHERE id=$1",[a.id,encryptMfaSecret(key,a.id,secret)]);
 const [{ms}]=(await db.query<{ms:string}>("SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS ms")).rows;
 const strong=(await loginAdmin({...deps(),mfaKey:key},a.email,password,null,totpAtCounter(secret,Math.floor(Number(ms)/30000))))!;
 await expect(controlAdminAccount(deps(),strong.token,a.id,input)).rejects.toMatchObject({code:"INVALID_STATE_TRANSITION"});
 await expect(controlAdminAccount(deps(runner(true)),strong.token,staff.id,input)).rejects.toThrow();
 expect(await runner()(q=>requireAdminInTx(q,staffSession.token,"READ",true))).not.toBeNull();
 expect(await controlAdminAccount(deps(),strong.token,staff.id,input)).toEqual({id:staff.id,active:false,revokedSessions:1,changed:true});
 expect(await runner()(q=>requireAdminInTx(q,staffSession.token,"READ",true))).toBeNull();
 expect(await loginAdmin(deps(),staff.email,password,null)).toBeNull();
 expect(await controlAdminAccount(deps(),strong.token,staff.id,input)).toMatchObject({changed:false,revokedSessions:0});
 expect((await db.query("SELECT action,evidence_note FROM admin_audit_logs WHERE target_id=$1 AND action='ADMIN_DEACTIVATE'",[staff.id])).rows).toEqual([{action:"ADMIN_DEACTIVATE",evidence_note:"STAFF_DEPARTURE"}]);
});

it("strict MFA mode rejects bootstrap logins and previously issued password-only sessions",async()=>{
 const a=await account(),key=randomBytes(32),secret=randomBytes(20);
 const weak=(await loginAdmin(deps(),a.email,password,null))!;
 const strict={...deps(),allowPasswordOnly:"MFA_REQUIRED" as const,mfaKey:key};
 expect(await loginAdmin(strict,a.email,password,null)).toBeNull();
 expect(await runner()(q=>requireAdminInTx(q,weak.token,"READ",strict.allowPasswordOnly))).toBeNull();
 await db.query("UPDATE admins SET mfa_secret_encrypted=$2 WHERE id=$1",[a.id,encryptMfaSecret(key,a.id,secret)]);
 const [{ms}]=(await db.query<{ms:string}>("SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS ms")).rows;
 const code=totpAtCounter(secret,Math.floor(Number(ms)/30000));
 const strong=(await loginAdmin(strict,a.email,password,null,code))!;
 expect(await runner()(q=>requireAdminInTx(q,strong.token,"READ",strict.allowPasswordOnly))).not.toBeNull();
 expect(await loginAdmin(strict,a.email,password,null,code)).toBeNull();
});

// No external provider call: captures only the synthetic test code. Real provider E2E is separate.
it('preview email proof is browser-bound, expiring, single-use and not a TOTP session',async()=>{
 const a=await account(),key=randomBytes(32),secret=randomBytes(20);
 await db.query('UPDATE admins SET mfa_secret_encrypted=$2 WHERE id=$1',[a.id,encryptMfaSecret(key,a.id,secret)]);
 const config={account:a.email,recipient:'director@example.com',apiKey:'test'};
 const d={...deps(),allowPasswordOnly:'MFA_REQUIRED' as const,mfaKey:key,limitMfa:async()=>{}};
 let code=''; const send=async (_recipient:string,value:string)=>{code=value;};
 expect(await issuePreviewEmailOtp(d,'unapproved@example.com','browser',config,send)).toBe(false);
 expect(await issuePreviewEmailOtp(d,config.recipient,'browser',config,send)).toBe(true);
 expect(code).toMatch(/^\d{6}$/);
 expect(await issuePreviewEmailOtp(d,config.recipient,'browser',config,send)).toBe(false);
 const proof={code,binding:'browser',config};
 expect(await loginAdmin(d,config.recipient,null,null,undefined,{...proof,binding:'wrong'})).toBeNull();
 expect(await loginAdmin(d,a.email,null,null,undefined,proof)).toBeNull();
 expect(await loginAdmin(d,config.recipient,password,null,undefined,proof)).toBeNull();
 expect(await loginAdmin(d,a.email,null,null)).toBeNull();
 const results=await Promise.all([1,2].map(()=>loginAdmin(d,config.recipient,null,null,undefined,proof)));
 expect(results.filter(Boolean)).toHaveLength(1);
 const s=results.find(Boolean)!;
 const [row]=(await db.query('SELECT mfa_verified_at,preview_email_verified_at FROM admin_sessions WHERE id=$1',[s.admin.sessionId])).rows;
 expect(row.mfa_verified_at).toBeNull();expect(row.preview_email_verified_at).not.toBeNull();
 expect(await runner()(tx=>requireAdminInTx(tx,s.token,'READ','MFA_REQUIRED',true))).toBeNull();
 // Outside the exact explicitly enabled rehearsal environment it is not an authenticated session.
 expect(await runner()(tx=>requireAdminInTx(tx,s.token,'READ','MFA_REQUIRED'))).toBeNull();
 expect(await loginAdmin(d,config.recipient,null,null,undefined,proof)).toBeNull();
 await db.query("UPDATE admins SET preview_email_otp_sent_at=clock_timestamp()-interval '6 minutes' WHERE id=$1",[a.id]);
 expect(await issuePreviewEmailOtp(d,config.recipient,'browser',config,send)).toBe(true);
 await db.query("UPDATE admins SET preview_email_otp_sent_at=clock_timestamp()-interval '6 minutes' WHERE id=$1",[a.id]);
 expect(await loginAdmin(d,config.recipient,null,null,undefined,{code,binding:'browser',config})).toBeNull();
});

it('allows only scoped business capabilities for director email session in protected rehearsal',async()=>{
 const a=await account('SUPER_ADMIN'),key=randomBytes(32),secret=randomBytes(20),email='director-preview@example.test';
 await db.query('UPDATE admins SET email=$2,mfa_secret_encrypted=$3 WHERE id=$1',[a.id,email,encryptMfaSecret(key,a.id,secret)]);
 const config={account:email,recipient:'director@example.com',apiKey:'test',allowTestOperations:true};
 const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'track-f/protected-rehearsal-candidate',NAZIR_RUNTIME_ENV:'test',NAZIR_PROTECTED_REHEARSAL_ENABLED:'true',NAZIR_ADMIN_STRICT_MFA:'true',NAZIR_ADMIN_EMAIL_OTP_ENABLED:'true',NAZIR_ADMIN_EMAIL_OTP_TEST_OPERATIONS:'true',NAZIR_ADMIN_EMAIL_OTP_RECIPIENT:config.recipient,RESEND_API_KEY:config.apiKey,DATABASE_URL:'postgresql://nazir_ops_runtime:dummy@ep-ancient-queen-bizybgt6.c-5.ap-southeast-1.aws.neon.tech:5432/nazir_ops_preview_test'};
 const d={...deps(),allowPasswordOnly:'MFA_REQUIRED' as const,mfaKey:key,limitMfa:async()=>{}};
 let code='';
 try{
  for(const [name,value] of Object.entries(env))vi.stubEnv(name,value);
  expect(await issuePreviewEmailOtp(d,config.recipient,'binding',config,async(_recipient,value)=>{code=value;})).toBe(true);
  const result=await loginAdmin(d,config.recipient,null,null,undefined,{code,binding:'binding',config});expect(result?.admin.role).toBe('SUPER_ADMIN');
  const check=(action:string,strong=false)=>runner()(tx=>requireAdminInTx(tx,result!.token,action,'MFA_REQUIRED',strong));
  for(const action of ['READ','SEAT_BLOCK','SEAT_UNBLOCK','REFUND_REQUEST','REFUND_APPROVE','REFUND_VERIFY','AUDIT_READ'])expect(await check(action)).not.toBeNull();
  expect(await check('REFUND_VERIFY',true)).not.toBeNull();
  for(const action of ['ADMIN_MANAGE','PII_REVEAL','REFUND_EXECUTE','OUTBOX_RETRY','UNKNOWN'])expect(await check(action)).toBeNull();
  expect(await check('READ',true)).toBeNull();
  vi.stubEnv('NAZIR_ADMIN_EMAIL_OTP_TEST_OPERATIONS','false');expect(await check('SEAT_BLOCK')).toBeNull();
  vi.stubEnv('NAZIR_ADMIN_EMAIL_OTP_TEST_OPERATIONS','true');vi.stubEnv('VERCEL_ENV','production');expect(await check('READ')).toBeNull();
  vi.stubEnv('VERCEL_ENV','preview');
  await db.query("UPDATE admins SET preview_email_otp_sent_at=clock_timestamp()-interval '61 seconds' WHERE id=$1",[a.id]);
  expect(await issuePreviewEmailOtp(d,config.recipient,'remembered-binding',config,async(_recipient,value)=>{code=value;})).toBe(true);
  const remembered=await loginAdmin(d,config.recipient,null,null,undefined,{code,binding:'remembered-binding',config},{remember:true,userAgent:'Mozilla/5.0 (iPhone) Safari/605.1'});
  expect(remembered?.maxAgeSeconds).toBe(30*86400);
  const sid=remembered!.admin.sessionId;
  const [initial]=(await db.query<{absolute:Date;idleDays:number;absoluteDays:number}>(`SELECT absolute_expires_at AS absolute,
    extract(epoch FROM idle_expires_at-created_at)::int/86400 AS "idleDays",
    extract(epoch FROM absolute_expires_at-created_at)::int/86400 AS "absoluteDays" FROM admin_sessions WHERE id=$1`,[sid])).rows;
  expect(initial.idleDays).toBe(7);expect(initial.absoluteDays).toBe(30);
  await db.query("UPDATE admin_sessions SET preview_email_verified_at=clock_timestamp()-interval '13 hours' WHERE id=$1",[sid]);
  const rcheck=(action:string,token=remembered!.token)=>runner()(tx=>requireAdminInTx(tx,token,action,'MFA_REQUIRED'));
  expect(await rcheck('READ')).not.toBeNull();
  await expect(rcheck('REFUND_VERIFY')).rejects.toBeInstanceOf(AdminReauthRequired);
  await db.query("UPDATE admins SET preview_email_otp_sent_at=clock_timestamp()-interval '61 seconds' WHERE id=$1",[a.id]);
  const send=async (_config:unknown,_recipient:string,value:string)=>{code=value;};
  expect(await reauthenticateAdmin(d,remembered!.token,'remembered-binding',{action:'send'},send)).toEqual({sent:true});
  expect(await loginAdmin(d,config.recipient,null,null,undefined,{code,binding:'remembered-binding',config})).toBeNull();
  expect(await reauthenticateAdmin(d,remembered!.token,'wrong-binding',{action:'verify',code},send)).toBeNull();
  const restored=await reauthenticateAdmin(d,remembered!.token,'remembered-binding',{action:'verify',code},send);
  expect(restored&&'token' in restored).toBe(true);
  if(!restored||!('token' in restored))throw new Error('Missing rotated token');
  expect(restored.token).not.toBe(remembered!.token);
  expect(await rcheck('READ')).toBeNull();
  expect(await rcheck('REFUND_VERIFY',restored.token)).not.toBeNull();
  expect(await reauthenticateAdmin(d,restored.token,'remembered-binding',{action:'verify',code},send)).toBeNull();
  expect((await db.query<{absolute:Date}>('SELECT absolute_expires_at AS absolute FROM admin_sessions WHERE id=$1',[sid])).rows[0].absolute).toEqual(initial.absolute);
  const devices=await runner()(async tx=>listAdminDeviceSessions(tx,(await requireAdminInTx(tx,restored.token,'READ','MFA_REQUIRED'))!));
  expect(devices[0]).toMatchObject({id:sid,current:true,remembered:true,device:'iPhone · Safari'});
  expect(devices.some(x=>x.id===result!.admin.sessionId)).toBe(true);
  const revoke=(target:string|null)=>runner()(async tx=>revokeOtherAdminSessions(tx,(await requireAdminInTx(tx,restored.token,'READ','MFA_REQUIRED'))!,target));
  expect(await revoke(sid)).toBe(0);expect(await revoke(randomUUID())).toBe(0);
  expect(await revoke(result!.admin.sessionId)).toBe(1);expect(await check('READ')).toBeNull();
  expect(await rcheck('READ',restored.token)).not.toBeNull();
  await db.query("UPDATE admin_sessions SET idle_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[sid]);
  expect(await rcheck('READ',restored.token)).toBeNull();


 }finally{vi.unstubAllEnvs();}
});

 
import {handleAdminRead} from '../../../src/server/admin/read-route';
import {ADMIN_COOKIE} from '../../../src/server/admin/credentials';
it('returns full manual booking contacts to authenticated staff and super admins, not logged-out or disabled users',async()=>{
 const keys={name:'test',currentVersion:'v1',keys:new Map([['v1',Buffer.alloc(32,4)]])};
 const w=await mkWorld(db),at=new Date();
 const fields={customer_name:encryptPii(keys,'orders.customer_name','홍길동'),customer_phone:encryptPii(keys,'orders.customer_phone','01012345678')};
 const order=await mkOrder(db,w.ref(w.u1,w.is1),{...fields,payment_mode:'MANUAL_TRANSFER',created_at:at,deposit_due_at:new Date(at.getTime()+600000),hold_expires_at:new Date(at.getTime()+1200000)});
 const legacy=await mkOrder(db,w.ref(w.u2,w.is2),fields);
 const readDeps={...deps(),security:()=>({appOrigin:'https://example.test',csrfKeys:keys}),piiKeys:()=>keys};
 const request=(path:string,token?:string)=>new Request('https://example.test'+path,{headers:token?{cookie:ADMIN_COOKIE+'='+token}:{}});
 const target={kind:'orders' as const,id:order.id as string};
 expect((await handleAdminRead(request('/orders/'+order.id),readDeps,target)).status).toBe(401);
 for(const role of ['STAFF','SUPER_ADMIN']){
  const a=await account(role),session=(await loginAdmin(deps(),a.email,password,null))!;
  const list=await handleAdminRead(request('/orders?orderNumber='+order.order_number,session.token),readDeps,{kind:'orders'});
  expect(list.status).toBe(200);expect(list.headers.get('cache-control')).toBe('no-store');
  expect(await list.json()).toMatchObject({items:[{id:order.id,customerName:'홍길동',customerPhone:'01012345678',contactUnmasked:true}]});
  const detail=await handleAdminRead(request('/orders/'+order.id,session.token),readDeps,target);
  expect(detail.status).toBe(200);const data=await detail.json();expect(data).toMatchObject({customerName:'홍길동',customerPhone:'01012345678',contactUnmasked:true});expect(data).not.toHaveProperty('customer_phone');
  const old=await handleAdminRead(request('/orders/'+legacy.id,session.token),readDeps,{kind:'orders',id:legacy.id});
  expect(await old.json()).toMatchObject({customerName:'홍**',customerPhone:'*******5678'});
  await db.query('UPDATE admins SET is_active=false WHERE id=$1::uuid',[a.id]);
  expect((await handleAdminRead(request('/orders/'+order.id,session.token),readDeps,target)).status).toBe(401);
 }
});
