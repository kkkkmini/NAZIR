/** No HTTP endpoint. Run only in a trusted private process, against a separately approved empty test DB. */
import {Client} from "pg";
import type {SqlExecutor,TxRunner} from "../src/server/db/sql";
import {privateTestTarget} from "../src/server/ops/private-target";
import {provisionPrivatePreviewTestAdmin} from "../src/server/admin/initial-provision";
import {parseMfaKey} from "../src/server/admin/mfa-secret";
async function main(){
 const target=privateTestTarget(process.env);
 const key=parseMfaKey(process.env.NAZIR_ADMIN_MFA_KEY??"");
 const raw=process.env.NAZIR_PRIVATE_ADMIN_TOTP_SECRET??"";
 const secret=Buffer.from(raw,"base64url");
 if(secret.length!==20||secret.toString("base64url")!==raw)throw new Error("ADMIN_BOOTSTRAP_INPUT_INVALID");
 const client=new Client({connectionString:target.url,connectionTimeoutMillis:5000,statement_timeout:10000});
 try{
  await client.connect();
  const tx:TxRunner=async fn=>{
   await client.query("BEGIN");
   try{
    const q:SqlExecutor=async<T>(s:string,p:unknown[])=>(await client.query(s,p)).rows as T[];
    const result=await fn(q);await client.query("COMMIT");return result;
   }catch(e){await client.query("ROLLBACK");throw e;}
  };
  const result=await provisionPrivatePreviewTestAdmin(tx,process.env,key,{email:process.env.NAZIR_PRIVATE_ADMIN_EMAIL??"",name:"Preview test administrator",password:process.env.NAZIR_PRIVATE_ADMIN_PASSWORD??"",secret,code:process.env.NAZIR_PRIVATE_ADMIN_TOTP_CODE??""});
  console.log(JSON.stringify({created:true,role:result.role,mfaEnrolled:true}));
 }finally{key.fill(0);secret.fill(0);await client.end();}
}
main().catch(()=>{console.error("PRIVATE_ADMIN_BOOTSTRAP_FAILED");process.exitCode=1;});
