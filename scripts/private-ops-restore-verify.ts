/** Compare two separately approved, frozen synthetic test databases. Does not execute backup/restore or mutate either DB. */
import {Client} from "pg";
import type {SqlExecutor} from "../src/server/db/sql";
import {privateTestTarget} from "../src/server/ops/private-target";
import {isSameDatabase,parseDatabaseUrl} from "../src/server/config/database-config";
import {privateDbFingerprint} from "../src/server/ops/private-db-fingerprint";
async function snapshot(url:string,expected:string){
  const client=new Client({connectionString:url,connectionTimeoutMillis:5000,statement_timeout:15000});
  await client.connect();
  try{
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const sql:SqlExecutor=async<T>(q:string,p:unknown[])=>(await client.query(q,p)).rows as T[];
    const [db]=await sql<{db:string}>("SELECT current_database() AS db",[]);
    if(db?.db!==expected)throw new Error("PRIVATE_DB_MISMATCH");
    const [pii]=await sql<{n:number}>(`SELECT count(*)::int AS n FROM identity_verifications WHERE provider<>'MOCK'`,[]);
    if(!pii||pii.n!==0)throw new Error("PRIVATE_RESTORE_NOT_SYNTHETIC");
    const data=await privateDbFingerprint(sql);
    await client.query("ROLLBACK");
    return data;
  }finally{await client.end();}
}
async function main(){
  if(process.env.NAZIR_PRIVATE_RESTORE_FROZEN_SYNTHETIC!=="true")throw new Error("PRIVATE_RESTORE_DISABLED");
  const source=privateTestTarget(process.env);
  const restored=privateTestTarget({...process.env,DATABASE_URL_UNPOOLED:process.env.NAZIR_PRIVATE_RESTORE_URL,NAZIR_PRIVATE_OPS_DB_HOST:process.env.NAZIR_PRIVATE_RESTORE_HOST,NAZIR_PRIVATE_OPS_DB_NAME:process.env.NAZIR_PRIVATE_RESTORE_NAME});
  if(isSameDatabase(parseDatabaseUrl(source.url),parseDatabaseUrl(restored.url)))throw new Error("PRIVATE_RESTORE_SAME_DB");
  const a=await snapshot(source.url,source.database),b=await snapshot(restored.url,restored.database);
  const mismatched=Object.keys(a.tables).filter(k=>JSON.stringify(a.tables[k])!==JSON.stringify(b.tables[k]));
  const sequenceMatches=JSON.stringify(a.sequence)===JSON.stringify(b.sequence);
  // A blank database is not a successful recovery drill.
  const populated=a.tables.orders.count>0&&a.tables.payments.count>0&&a.tables.tickets.count>0&&a.tables.outbox_events.count>0;
  const ok=populated&&sequenceMatches&&mismatched.length===0;
  console.log(JSON.stringify({tablesChecked:Object.keys(a.tables).length,mismatched,sequenceMatches,populated,ok}));
  if(!ok)process.exitCode=1;
}
main().catch(()=>{console.error("PRIVATE_RESTORE_VERIFY_FAILED");process.exitCode=1;});
