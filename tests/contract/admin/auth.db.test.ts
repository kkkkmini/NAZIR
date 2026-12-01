import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { cloneTestDb, destroyTestDb, resolveTestServer, type TestDb } from '../schema/helpers/pg';
import type { SqlExecutor, TxRunner } from '../../../src/server/db/sql';
import { adminTokenHash, hashAdminPassword } from '../../../src/server/admin/credentials';
import { AdminPermissionDenied, loginAdmin, logoutAdmin, requireAdminInTx } from '../../../src/server/admin/session-store';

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
const deps=(tx=runner())=>({tx,allowPasswordOnly:true,limitLogin:async()=>{}});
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
