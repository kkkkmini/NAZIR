import {describe,it,expect} from "vitest";
import {parseManagedAccount} from "../../../src/server/admin/managed-accounts";
import {eligibleEmailAccount,MANAGED_EMAIL_PASSWORD,type PreviewEmailOtpConfig} from "../../../src/server/admin/preview-email-otp";
const input={id:null,name:"운영자",email:"NEW@example.com",phone:"01012345678",role:"STAFF",active:true};
describe("managed accounts",()=>{
 it("normalizes allowed fields and rejects malformed input",()=>{
  expect(parseManagedAccount(input)).toMatchObject({email:"new@example.com",phone:"010-1234-5678"});
  for(const x of [{...input,role:"OWNER"},{...input,phone:"123"},{...input,password:"x"}])expect(()=>parseManagedAccount(x)).toThrow();
 });
 it("accepts only explicitly managed account without a TOTP secret",()=>{
  const c:PreviewEmailOtpConfig={account:"new@example.com",recipient:"new@example.com",apiKey:"test",managed:true};
  const a={id:"x",email:c.account,role:"STAFF",is_active:true,password_hash:MANAGED_EMAIL_PASSWORD,mfa_secret_encrypted:null};
  expect(eligibleEmailAccount(a,c)).toBe(true);
  expect(eligibleEmailAccount({...a,password_hash:"old"},c)).toBe(false);
  expect(eligibleEmailAccount({...a,is_active:false},c)).toBe(false);
 });
});

import {applyManagedLifecycle,parseManagedLifecycle,DELETED_MANAGED_PASSWORD} from "../../../src/server/admin/managed-lifecycle";
import type {SqlExecutor} from "../../../src/server/db/sql";
describe("managed account lifecycle",()=>{
 const actor={id:"00000000-0000-4000-8000-000000000001",role:"SUPER_ADMIN"};
 const id="00000000-0000-4000-8000-000000000002";
 it("rejects invalid actions, staff and self mutation before SQL",async()=>{
  const tx:SqlExecutor=async()=>{throw Error("unexpected SQL");};
  expect(()=>parseManagedLifecycle({id,action:"PURGE"})).toThrow();
  expect(()=>parseManagedLifecycle({id,action:"DELETE",extra:true})).toThrow();
  await expect(applyManagedLifecycle(tx,{...actor,role:"STAFF"},{id,action:"DELETE"})).rejects.toThrow();
  await expect(applyManagedLifecycle(tx,actor,{id:actor.id,action:"DELETE"})).rejects.toThrow();
 });
 it("preserves audit identity, frees email, clears OTP and revokes sessions atomically",async()=>{
  const calls:{sql:string;args:unknown[]}[]=[];
  const tx:SqlExecutor=async<T>(sql:string,args:unknown[])=>{calls.push({sql,args});return (sql.startsWith("SELECT")?[{id,role:"STAFF",is_active:true,password_hash:MANAGED_EMAIL_PASSWORD}]:[{id}]) as T[];};
  expect(await applyManagedLifecycle(tx,actor,{id,action:"DELETE"})).toEqual({id,active:false,deleted:true});
  expect(calls[1].sql).toContain("phone_encrypted=NULL");expect(calls[1].args).toEqual([id,"deleted-managed+"+id+"@accounts.test",DELETED_MANAGED_PASSWORD]);
  expect(calls[2].sql).toContain("status='REVOKED'");expect(calls[3].args).toContain("ADMIN_DELETE");
  expect(calls.every(c=>!c.sql.includes("DELETE FROM admins"))).toBe(true);
 });
 it("does not reactivate deleted or legacy accounts",async()=>{
  for(const password_hash of [DELETED_MANAGED_PASSWORD,"legacy"]){
   const tx:SqlExecutor=async<T>()=>[{id,role:"STAFF",is_active:false,password_hash}] as T[];
   await expect(applyManagedLifecycle(tx,actor,{id,action:"ACTIVATE"})).rejects.toThrow();
  }
 });
});
