import {randomBytes} from "node:crypto";
import {afterAll,beforeAll,expect,inject,it} from "vitest";
import {cloneTestDb,destroyTestDb,resolveTestServer,type TestDb} from "../schema/helpers/pg";
import type {SqlExecutor,TxRunner} from "../../../src/server/db/sql";
import {provisionInitialTestAdmin} from "../../../src/server/admin/initial-provision";
import {loginAdmin} from "../../../src/server/admin/session-store";
import {totpAtCounter} from "../../../src/server/admin/totp";
let db:TestDb;
beforeAll(async()=>{db=await cloneTestDb(resolveTestServer(),inject("templateDb"));});
afterAll(async()=>{if(db)await destroyTestDb(db);});
const tx:TxRunner=async fn=>{
 const c=await db.pool.connect();
 try{await c.query("BEGIN");const q:SqlExecutor=async<T>(s:string,p:unknown[])=>(await c.query(s,p)).rows as T[];
  const result=await fn(q);await c.query("COMMIT");return result;
 }catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}
};
it("first test administrator is enrolled atomically; concurrent provisioning cannot create a second",async()=>{
 const [{name,ms}]=(await db.query<{name:string;ms:string}>("SELECT current_database() AS name,floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS ms")).rows;
 const env={NAZIR_RUNTIME_ENV:"test",NAZIR_TEST_ADMIN_BOOTSTRAP_ENABLED:"true",NAZIR_TEST_ADMIN_BOOTSTRAP_DB:name,DATABASE_URL:db.url};
 const key=randomBytes(32),secret=randomBytes(20),counter=Math.floor(Number(ms)/30000);
 const input={email:"initial@example.test",name:"Initial test administrator",password:"test-only-admin-password",secret,code:totpAtCounter(secret,counter)};
 await expect(provisionInitialTestAdmin(tx,{...env,VERCEL_ENV:"preview"},key,input)).rejects.toThrow("ADMIN_BOOTSTRAP_DISABLED");
 const result=await Promise.allSettled([provisionInitialTestAdmin(tx,env,key,input),provisionInitialTestAdmin(tx,env,key,{...input,email:"other@example.test"})]);
 expect(result.filter(x=>x.status==="fulfilled")).toHaveLength(1);
 const [{id,email,password_hash,mfa_secret_encrypted}]=(await db.query<{id:string;email:string;password_hash:string;mfa_secret_encrypted:string}>("SELECT id,email,password_hash,mfa_secret_encrypted FROM admins")).rows;
 expect(password_hash).not.toBe(input.password);expect(mfa_secret_encrypted).not.toBe(secret.toString("base64url"));
 expect((await db.query("SELECT action FROM admin_audit_logs WHERE target_id=$1",[id])).rows).toEqual([{action:"ADMIN_TEST_BOOTSTRAP"}]);
 const deps={tx,allowPasswordOnly:"MFA_REQUIRED" as const,mfaKey:key,limitLogin:async()=>{}};
 expect(await loginAdmin(deps,email,input.password,null,input.code)).toBeNull();
 const [{now}]=(await db.query<{now:string}>("SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS now")).rows;
 expect(await loginAdmin(deps,email,input.password,null,totpAtCounter(secret,Math.floor(Number(now)/30000)+1))).not.toBeNull();
});
