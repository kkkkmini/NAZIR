import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it, vi } from 'vitest';
import { cloneTestDb, destroyTestDb, resolveTestServer, type TestDb } from '../schema/helpers/pg';
import type { SqlExecutor, TxRunner } from '../../../src/server/db/sql';
import { adminTokenHash, hashAdminPassword } from '../../../src/server/admin/credentials';
import { AdminPermissionDenied, issuePreviewEmailOtp, loginAdmin, logoutAdmin, requireAdminInTx } from '../../../src/server/admin/session-store';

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

import {randomBytes} from 'node:crypto';
// Legacy schema columns remain readable for migration and audit compatibility.
const historicalCredential='retired-credential-fixture';
it('enforces MFA counter database constraints',async()=>{const a=await account();await expect(db.query('UPDATE admins SET mfa_last_counter=1 WHERE id=$1',[a.id])).rejects.toMatchObject({code:'23514'});await expect(db.query("UPDATE admins SET mfa_secret_encrypted='test',mfa_last_counter=-1 WHERE id=$1",[a.id])).rejects.toMatchObject({code:'23514'});});


it('rejects retired credentials and invalidates weak sessions once the account state changes',async()=>{
 const a=await account(),weak=(await loginAdmin(deps(),a.email,password,null))!;
 await db.query('UPDATE admins SET mfa_secret_encrypted=$2 WHERE id=$1',[a.id,historicalCredential]);
 expect(await runner()(tx=>requireAdminInTx(tx,weak.token,'READ',true))).toBeNull();
 expect(await loginAdmin(deps(),a.email,password,null)).toBeNull();
 expect(await loginAdmin(deps(),a.email,password,null,'123456')).toBeNull();
});
/** Only DB fixtures may synthesize historical high-assurance sessions, to verify legacy authorization invariants. */
async function historicalSession(a:Awaited<ReturnType<typeof account>>){
 const session=(await loginAdmin(deps(),a.email,password,null))!;
 await db.query('UPDATE admins SET mfa_secret_encrypted=$2 WHERE id=$1',[a.id,historicalCredential]);
 await db.query('UPDATE admin_sessions SET mfa_verified_at=clock_timestamp() WHERE id=$1',[session.admin.sessionId]);
 return session;
}

import {revealOrderPii} from "../../../src/server/admin/pii-reveal";
import {encryptPii} from "../../../src/server/lib/crypto/pii";
import {mkWorld,mkOrder} from "../schema/helpers/fixtures";
it("PII reveal requires MFA and SUPER_ADMIN and audits only field/reason before response",async()=>{
 const ring={name:"NAZIR_PII_ENC",currentVersion:"v1",keys:new Map([["v1",randomBytes(32)]])};
 const w=await mkWorld(db),phone="01012345678",name="Synthetic Test";
 const order=await mkOrder(db,w.ref(w.u1,w.is1),{customer_name:encryptPii(ring,"orders.customer_name",name),customer_phone:encryptPii(ring,"orders.customer_phone",phone)});
 const superAdmin=await account("SUPER_ADMIN"),staff=await account("STAFF");
 const weak=(await loginAdmin(deps(),superAdmin.email,password,null))!;
 const input={field:"customerPhone",reason:"CUSTOMER_CONTACT"};
 expect(await revealOrderPii(deps(),weak.token,order.id,input,()=>ring)).toBeNull();

 const staffSession=await historicalSession(staff);
 await expect(revealOrderPii(deps(),staffSession.token,order.id,input,()=>ring)).rejects.toBeInstanceOf(AdminPermissionDenied);
 const strong=await historicalSession(superAdmin);
 await expect(revealOrderPii(deps(runner(true)),strong.token,order.id,input,()=>ring)).rejects.toThrow();
 expect(await revealOrderPii(deps(),strong.token,order.id,input,()=>ring)).toEqual({field:"customerPhone",value:phone});
 const records=(await db.query("SELECT evidence_note,after_data FROM admin_audit_logs WHERE target_id=$1 AND action='PII_REVEAL'",[order.id])).rows;
 expect(records).toEqual([{evidence_note:"CUSTOMER_CONTACT",after_data:{field:"customerPhone"}}]);
 expect(JSON.stringify(records)).not.toContain(phone);
});

import {controlAdminAccount} from "../../../src/server/admin/account-control";
it("MFA super administrator can revoke departing staff atomically, without resetting credentials",async()=>{
 const a=await account("SUPER_ADMIN"),staff=await account("STAFF");
 const weak=(await loginAdmin(deps(),a.email,password,null))!;
 const staffSession=(await loginAdmin(deps(),staff.email,password,null))!;
 const input={action:"DEACTIVATE",reason:"STAFF_DEPARTURE"};
 expect(await controlAdminAccount(deps(),weak.token,staff.id,input)).toBeNull();
 const strong=await historicalSession(a);
 await expect(controlAdminAccount(deps(),strong.token,a.id,input)).rejects.toMatchObject({code:"INVALID_STATE_TRANSITION"});
 await expect(controlAdminAccount(deps(runner(true)),strong.token,staff.id,input)).rejects.toThrow();
 expect(await runner()(q=>requireAdminInTx(q,staffSession.token,"READ",true))).not.toBeNull();
 expect(await controlAdminAccount(deps(),strong.token,staff.id,input)).toEqual({id:staff.id,active:false,revokedSessions:1,changed:true});
 expect(await runner()(q=>requireAdminInTx(q,staffSession.token,"READ",true))).toBeNull();
 expect(await loginAdmin(deps(),staff.email,password,null)).toBeNull();
 expect(await controlAdminAccount(deps(),strong.token,staff.id,input)).toMatchObject({changed:false,revokedSessions:0});
 expect((await db.query("SELECT action,evidence_note FROM admin_audit_logs WHERE target_id=$1 AND action='ADMIN_DEACTIVATE'",[staff.id])).rows).toEqual([{action:"ADMIN_DEACTIVATE",evidence_note:"STAFF_DEPARTURE"}]);
});

it("strict email mode rejects retired passwords, codes and legacy authenticator sessions",async()=>{
 const a=await account(),key=randomBytes(32),weak=(await loginAdmin(deps(),a.email,password,null))!;
 const strict={...deps(),allowPasswordOnly:"MFA_REQUIRED" as const,mfaKey:key};
 expect(await loginAdmin(strict,a.email,password,null)).toBeNull();
 expect(await runner()(q=>requireAdminInTx(q,weak.token,"READ",strict.allowPasswordOnly))).toBeNull();
 const old=await historicalSession(a);
 expect(await loginAdmin(strict,a.email,password,null,"123456")).toBeNull();
 expect(await runner()(q=>requireAdminInTx(q,old.token,"READ",strict.allowPasswordOnly))).toBeNull();
});

// No external provider call: captures only the synthetic test code. Real provider E2E is separate.
it('preview email proof is browser-bound, expiring, single-use and not a TOTP session',async()=>{
 const a=await account(),key=randomBytes(32);
 await db.query('UPDATE admins SET mfa_secret_encrypted=$2 WHERE id=$1',[a.id,historicalCredential]);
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
 const a=await account('SUPER_ADMIN'),key=randomBytes(32),email='director-preview@example.test';
 await db.query('UPDATE admins SET email=$2,mfa_secret_encrypted=$3 WHERE id=$1',[a.id,email,historicalCredential]);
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
