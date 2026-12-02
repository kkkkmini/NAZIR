import {randomUUID} from "node:crypto";
import type {TxRunner} from "../db/sql";
import {assertDatabaseMatchesEnv,canonicalDatabaseHost} from "../config/database-config";
import {hashAdminPassword} from "./credentials";
import {encryptMfaSecret} from "./mfa-secret";
import {verifyTotp} from "./totp";
import {privateTestTarget} from "../ops/private-target";
type Env=Record<string,string|undefined>;
/** First-account primitive for explicitly enabled isolated localhost test DB only.
 * No HTTP route, no recovery, no additional account, no credential bypass.
 * Production ceremony and identity verification require separate approval.
 */
export async function provisionInitialTestAdmin(tx:TxRunner,env:Env,key:Buffer,input:{email:string;name:string;password:string;secret:Buffer;code:string}){
 if(env.VERCEL_ENV||env.NAZIR_RUNTIME_ENV!=="test"||env.NAZIR_TEST_ADMIN_BOOTSTRAP_ENABLED!=="true"||key.length!==32)throw new Error("ADMIN_BOOTSTRAP_DISABLED");
 const db=assertDatabaseMatchesEnv("test",env.DATABASE_URL);
 if(canonicalDatabaseHost(db.host)!=="localhost"||db.database!==env.NAZIR_TEST_ADMIN_BOOTSTRAP_DB)throw new Error("ADMIN_BOOTSTRAP_TARGET_INVALID");
 return provisionFirstAdmin(tx,db.database,key,input);
}
type Input={email:string;name:string;password:string;secret:Buffer;code:string};
/** Private process only. Explicitly approved dedicated test DB; original localhost guard remains unchanged. */
export async function provisionPrivatePreviewTestAdmin(tx:TxRunner,env:Env,key:Buffer,input:Input){
 if(env.VERCEL_ENV||env.NAZIR_PRIVATE_ADMIN_BOOTSTRAP_ENABLED!=="true"||key.length!==32)throw new Error("ADMIN_BOOTSTRAP_DISABLED");
 const target=privateTestTarget(env);
 const db=assertDatabaseMatchesEnv("test",target.url,"DATABASE_URL_UNPOOLED");
 if(!db.host.endsWith(".neon.tech")||db.database!==env.NAZIR_PRIVATE_ADMIN_BOOTSTRAP_DB||
    !/^nazir_[a-z0-9_]+_test$/.test(db.database)||!input.email.endsWith("@example.test"))throw new Error("ADMIN_BOOTSTRAP_TARGET_INVALID");
 return provisionFirstAdmin(tx,db.database,key,input);
}
async function provisionFirstAdmin(tx:TxRunner,database:string,key:Buffer,input:Input){
 const {email,name,password,secret,code}=input;
 if(typeof email!=="string"||email!==email.toLowerCase()||email.length>254||!/^\S+@\S+\.\S+$/.test(email)||
   typeof name!=="string"||!name.trim()||name.length>100||typeof password!=="string"||password.length<12||Buffer.byteLength(password)>1024||secret.length!==20)throw new Error("ADMIN_BOOTSTRAP_INPUT_INVALID");
 const hash=await hashAdminPassword(password);
 return tx(async q=>{
  const [target]=await q<{name:string}>("SELECT current_database() AS name",[]);
  if(target.name!==database)throw new Error("ADMIN_BOOTSTRAP_TARGET_INVALID");
  await q("SELECT 1 AS locked FROM pg_advisory_xact_lock(16299122,15001)",[]);
  const [existing]=await q<{present:boolean}>("SELECT EXISTS(SELECT 1 FROM admins) AS present",[]);
  if(existing.present)throw new Error("ADMIN_BOOTSTRAP_ALREADY_INITIALIZED");
  const [clock]=await q<{ms:string}>("SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS ms",[]);
  const counter=verifyTotp(secret,code,Number(clock.ms),null);
  if(counter===null)throw new Error("ADMIN_BOOTSTRAP_TOTP_INVALID");
  const id=randomUUID();
  await q("INSERT INTO admins(id,email,name,password_hash,role,is_active,mfa_secret_encrypted,mfa_last_counter) VALUES($1::uuid,$2,$3,$4,'SUPER_ADMIN',true,$5,$6::bigint) RETURNING id",[id,email,name.trim(),hash,encryptMfaSecret(key,id,secret),String(counter)]);
  await q("INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,after_data) VALUES($1::uuid,'ADMIN_TEST_BOOTSTRAP','ADMIN',$1::uuid,jsonb_build_object('role','SUPER_ADMIN','mfaEnrolled',true)) RETURNING id",[id]);
  return {id,role:"SUPER_ADMIN" as const};
 });
}
