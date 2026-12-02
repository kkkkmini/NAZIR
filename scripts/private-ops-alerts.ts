/** One-shot test delivery through a private process; no automatic scheduling or receiver activation. */
import { Client } from "pg";
import type { SqlExecutor } from "../src/server/db/sql";
import { privateTestTarget } from "../src/server/ops/private-target";
import { isolatedAlertPort } from "../src/server/jobs/alert-http-port";
import { runAlertDelivery } from "../src/server/jobs/alert-delivery";
async function main(){
  const target=privateTestTarget(process.env);
  const port=isolatedAlertPort(process.env);
  const activeSince=process.env.NAZIR_TEST_ALERT_ACTIVE_SINCE;
  if(!activeSince || !Number.isFinite(Date.parse(activeSince)) || new Date(activeSince).toISOString()!==activeSince)throw new Error("TEST_ALERT_CONFIG_INVALID");
  const client=new Client({connectionString:target.url,connectionTimeoutMillis:5000,statement_timeout:10000});
  await client.connect();
  try{
    const sql:SqlExecutor=async<T>(query:string,params:unknown[]) => (await client.query(query,params)).rows as T[];
    const [db]=await sql<{db:string}>("SELECT current_database() AS db",[]);
    if(db?.db!==target.database)throw new Error("PRIVATE_DB_MISMATCH");
    const summary=await runAlertDelivery(sql,port,{maxAttempts:3,leaseMs:30000,retryMs:60000,batchSize:1,activeSince});
    console.log(JSON.stringify(summary));
    if(summary.retry||summary.dead||summary.lostLease)process.exitCode=1;
  }finally{await client.end();}
}
main().catch(()=>{console.error("PRIVATE_ALERT_RUN_FAILED");process.exitCode=1;});
