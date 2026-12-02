/** Read-only exact migration audit. Never applies migrations or prints connection details. */
import { createHash } from "node:crypto";
import { readdir,readFile } from "node:fs/promises";
import { Client } from "pg";
import { privateTestTarget } from "../src/server/ops/private-target";

async function main(){
  const target=privateTestTarget(process.env);
  const dirs=(await readdir("prisma/migrations",{withFileTypes:true})).filter(d=>d.isDirectory()).map(d=>d.name).sort();
  const expected=new Map(await Promise.all(dirs.map(async name=>[name,createHash("sha256").update(await readFile("prisma/migrations/"+name+"/migration.sql")).digest("hex")] as const)));
  const client=new Client({connectionString:target.url,connectionTimeoutMillis:5000,statement_timeout:10000});
  await client.connect();
  try{
    await client.query("BEGIN READ ONLY");
    const {rows:[db]}=await client.query("SELECT current_database() AS db");
    if(db?.db!==target.database) throw new Error("PRIVATE_DB_MISMATCH");
    const {rows:[table]}=await client.query("SELECT to_regclass('public._prisma_migrations') IS NOT NULL AS present");
    const rows=table.present?(await client.query("SELECT migration_name,checksum,finished_at IS NOT NULL AS finished,rolled_back_at IS NOT NULL AS rolled_back FROM public._prisma_migrations")).rows:[];
    const finished=rows.filter(r=>r.finished&&!r.rolled_back);
    const names=new Set(finished.map(r=>r.migration_name));
    const mismatches=finished.filter(r=>expected.get(r.migration_name)!==r.checksum).length;
    const incomplete=rows.filter(r=>!r.finished&&!r.rolled_back).length;
    const missing=dirs.filter(n=>!names.has(n)).length;
    const duplicate=finished.length-names.size;
    await client.query("ROLLBACK");
    const ok=missing===0&&mismatches===0&&incomplete===0&&duplicate===0;
    console.log(JSON.stringify({expected:dirs.length,applied:finished.length,missing,mismatches,incomplete,duplicate,ok}));
    if(!ok)process.exitCode=1;
  }finally{await client.end();}
}
main().catch(()=>{console.error("PRIVATE_DB_AUDIT_FAILED");process.exitCode=1;});
