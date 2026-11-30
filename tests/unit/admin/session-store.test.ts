import { beforeAll, describe, expect, it } from 'vitest';
import type { SqlExecutor, TxRunner } from '../../../src/server/db/sql';
import { hashAdminPassword, newAdminToken, adminTokenHash } from '../../../src/server/admin/credentials';
import { AdminPermissionDenied, loginAdmin, logoutAdmin, requireAdminInTx } from '../../../src/server/admin/session-store';
const ID='00000000-0000-4000-8000-000000000001';
const SID='00000000-0000-4000-8000-000000000002';
const now=1_000_000;
let passwordHash:string;
beforeAll(async()=>{passwordHash=await hashAdminPassword('test-password');},10000);
function fixture(options:{active?:boolean; role?:string; status?:string; idle?:number; absolute?:number; mfa?:string|null; auditFails?:boolean; changedHash?:boolean}={}) {
  const calls:{sql:string;params:unknown[]}[]=[];
  let commits=0,rollbacks=0;
  const execute:SqlExecutor=async <T>(sql:string,params:unknown[]):Promise<T[]>=>{
    calls.push({sql,params});
    let rows:unknown[];
    if(sql.includes('FROM admins WHERE')) rows=[{id:ID,email:'admin@example.test',name:'Admin',role:options.role??'STAFF',is_active:options.active??true,password_hash:options.changedHash&&sql.includes('FOR UPDATE')?'changed':passwordHash,mfa_secret_encrypted:options.mfa??null}];
    else if(sql.includes('SELECT admin_id FROM admin_sessions')) rows=[{admin_id:ID}];
    else if(sql.includes('AS idle_ms')) rows=[{id:SID,admin_id:ID,status:options.status??'ACTIVE',idle_ms:options.idle??now+500,absolute_ms:options.absolute??now+1000,mfa_verified_at:null}];
    else if(sql.includes(' AS ms')) rows=[{ms:now}];
    else if(sql.includes('INSERT INTO admin_audit_logs')&&options.auditFails) throw new Error('audit failure');
    else rows=[{id:SID}];
    return rows as T[];
  };
  const tx:TxRunner=async fn=>{try{const value=await fn(execute);commits++;return value;}catch(error){rollbacks++;throw error;}};
  return {calls,execute,tx,stats:()=>({commits,rollbacks})};
}
const email='admin@example.test';
const password='test-password';
describe('admin persistence with injected SQL executor (not real PostgreSQL)',()=>{
  it('enforces limit before lookup and persists only token hash',async()=>{
    const f=fixture();let limited=false;
    const result=await loginAdmin({tx:f.tx,allowPasswordOnly:true,limitLogin:async()=>{expect(f.calls).toHaveLength(0);limited=true;}},email,password,null);
    expect(limited).toBe(true);expect(result?.admin.role).toBe('STAFF');
    expect(f.calls.find(x=>x.sql.includes('INSERT INTO admin_sessions'))?.params[1]).toBe(adminTokenHash(result!.token));
    expect(JSON.stringify(f.calls)).not.toContain(result!.token);expect(JSON.stringify(f.calls)).not.toContain(password);
    expect(f.calls.some(x=>x.params.includes('ADMIN_LOGIN'))).toBe(true);
  });
  it('does not query database when rate limit rejects',async()=>{const f=fixture();await expect(loginAdmin({tx:f.tx,allowPasswordOnly:true,limitLogin:async()=>{throw new Error('limited');}},email,password,null)).rejects.toThrow('limited');expect(f.calls).toHaveLength(0);});
  it.each([{active:false},{mfa:'encrypted'},{changedHash:true}])('rejects invalidated accounts: %j',async options=>{const f=fixture(options);expect(await loginAdmin({tx:f.tx,allowPasswordOnly:true,limitLogin:async()=>{}},email,password,null)).toBeNull();expect(f.calls.some(x=>x.sql.includes('INSERT INTO admin_sessions'))).toBe(false);});
  it('rejects password-only login when disabled',async()=>{const f=fixture();await expect(loginAdmin({tx:f.tx,allowPasswordOnly:false,limitLogin:async()=>{}},email,password,null)).rejects.toThrow();expect(f.calls).toHaveLength(0);});
  it('revokes previous session and records audit before issuing new session',async()=>{const f=fixture();const token=newAdminToken();await loginAdmin({tx:f.tx,allowPasswordOnly:true,limitLogin:async()=>{}},email,password,token);expect(f.calls.some(x=>x.sql.includes("status='REVOKED'")&&x.params.includes(adminTokenHash(token)))).toBe(true);expect(f.calls.filter(x=>x.sql.includes('INSERT INTO admin_audit_logs')).map(x=>x.params[1])).toEqual(['ADMIN_LOGOUT','ADMIN_LOGIN']);});
  it('propagates audit error to transaction runner for rollback',async()=>{const f=fixture({auditFails:true});await expect(loginAdmin({tx:f.tx,allowPasswordOnly:true,limitLogin:async()=>{}},email,password,null)).rejects.toThrow('audit failure');expect(f.stats()).toEqual({commits:1,rollbacks:1});});
  it('caps idle renewal at absolute expiry',async()=>{const f=fixture();expect(await requireAdminInTx(f.execute,newAdminToken(),'READ',true)).not.toBeNull();expect(f.calls.find(x=>x.sql.includes('SET idle_expires_at'))?.params[1]).toBe(now+1000);});
  it.each([{active:false},{status:'REVOKED'},{idle:now},{absolute:now}])('rejects unusable session: %j',async options=>{const f=fixture(options);expect(await requireAdminInTx(f.execute,newAdminToken(),'READ',true)).toBeNull();expect(f.calls.some(x=>x.sql.includes('SET idle_expires_at'))).toBe(false);});
  it('denies STAFF elevated actions after authentication',async()=>{const f=fixture();await expect(requireAdminInTx(f.execute,newAdminToken(),'REVIEW_WITH_EVIDENCE',true)).rejects.toBeInstanceOf(AdminPermissionDenied);});
  it('logout revokes and audits using the same transaction',async()=>{const f=fixture();await logoutAdmin(f.tx,newAdminToken());expect(f.calls.some(x=>x.sql.includes("status='REVOKED'"))).toBe(true);expect(f.calls.some(x=>x.params.includes('ADMIN_LOGOUT'))).toBe(true);expect(f.stats()).toEqual({commits:1,rollbacks:0});});
});
