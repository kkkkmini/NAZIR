/**
 * Private process only; no HTTP route or automatic build execution.
 * Default is read-only preflight. Write requires separate process opt-in and an
 * explicitly approved existing synthetic PENDING order. Does not create orders,
 * reset sent events, enable deployments, or manipulate Sheets directly.
 */
import { Client } from "pg";
import type { SqlExecutor } from "../src/server/db/sql";
import { privateTestTarget, approvedSheetTarget } from "../src/server/ops/private-target";
import { GoogleServiceAuth } from "../src/server/outbox/google-service-auth";
import { GoogleSheetsAtomicTransport } from "../src/server/outbox/sheets-transport";
import { PilotGoogleSheetsAdapter,verifySlotHistory } from "../src/server/outbox/sheets-writer";
import { RecoverableOutboxRepository } from "../src/server/outbox/failure-repository";
import { projectOrderEvent } from "../src/server/outbox/projection";
import { runOutboxBatch } from "../src/server/outbox/worker";

async function main(){
  const target=privateTestTarget(process.env);
  const cfg=approvedSheetTarget(process.env);
  const write=process.env.NAZIR_PRIVATE_OPS_SHEET_WRITE==="true";
  const client=new Client({connectionString:target.url,connectionTimeoutMillis:5000,statement_timeout:10000});
  await client.connect();
  try{
    const sql:SqlExecutor=async<T>(query:string,params:unknown[]) => (await client.query(query,params)).rows as T[];
    const [identity]=await sql<{db:string}>(`SELECT current_database() AS db`,[]);
    if(identity?.db!==target.database) throw new Error("PRIVATE_DB_MISMATCH");
    // Session lock is valid only on the explicitly approved direct connection.
    const [lock]=await sql<{locked:boolean}>(`SELECT pg_try_advisory_lock(1296124489, 913) AS locked`,[]);
    if(!lock?.locked) throw new Error("PRIVATE_RUNNER_BUSY");
    const [schema]=await sql<{ready:boolean}>("SELECT to_regclass('public.outbox_attempt_logs') IS NOT NULL AS ready",[]);
    if(!schema?.ready) throw new Error("PRIVATE_SCHEMA_NOT_READY");
    const rows=await sql<{order_number:string;order_status:string;event_type:string;version:string;payload:unknown;status:string;payment_count:number;ticket_count:number}>(`
      SELECT o.order_number,o.status AS order_status,e.event_type,e.aggregate_version::text AS version,e.payload,e.status,
        (SELECT count(*)::int FROM payments p WHERE p.order_id=o.id) AS payment_count,
        (SELECT count(*)::int FROM tickets t JOIN order_items i ON i.id=t.order_item_id WHERE i.order_id=o.id) AS ticket_count
      FROM orders o JOIN identity_sessions i_session ON i_session.id=o.identity_session_id
      JOIN identity_verifications v ON v.id=i_session.identity_verification_id AND v.provider='MOCK' AND v.purpose='BOOKING'
      JOIN outbox_events e ON e.aggregate_type='ORDER' AND e.aggregate_id=o.id
      WHERE o.id=$1::uuid ORDER BY e.aggregate_version LIMIT 2`,[cfg.orderId]);
    if(rows.length!==1 || rows[0].order_status!=="PENDING" || rows[0].event_type!=="ORDER_CREATED" ||
      rows[0].version!=="1" || rows[0].payment_count!==0 || rows[0].ticket_count!==0 ||
      !["PENDING","RETRY","SENT"].includes(rows[0].status)) throw new Error("PRIVATE_ORDER_INVALID");
    const row=rows[0];
    const patch=projectOrderEvent(row.event_type,BigInt(row.version),row.payload);
    if(patch.orderNumber!==row.order_number) throw new Error("PRIVATE_ORDER_INVALID");
    const offset=BigInt(row.order_number.split("-")[2])-cfg.firstSequence;
    if(offset<BigInt(0)||offset>=BigInt(cfg.rowCapacity)) throw new Error("PRIVATE_SLOT_INVALID");
    const slot=Number(offset)+1;
    const auth=new GoogleServiceAuth({...cfg,readOnly:!write});
    const transport=new GoogleSheetsAtomicTransport(cfg,auth);
    const verify=async(status:string)=>verifySlotHistory(await transport.readSlot(slot),[{patch,status}],cfg);
    if(!await verify(row.status)) throw new Error("PRIVATE_HISTORY_INVALID");
    if(!write){console.log(JSON.stringify({preflight:"ok",write:false}));return;}
    if(row.status==="SENT"){console.log(JSON.stringify({preflight:"ok",alreadySent:true}));return;}
    const result=await runOutboxBatch(new RecoverableOutboxRepository(sql,cfg.orderId),new PilotGoogleSheetsAdapter(transport,cfg),
      {leaseMs:60000,maxAttempts:8,baseDelayMs:15000,maxDelayMs:120000},1);
    const [after]=await sql<{status:string}>(`SELECT status FROM outbox_events WHERE aggregate_type='ORDER' AND aggregate_id=$1::uuid AND aggregate_version=1`,[cfg.orderId]);
    if(!after || !await verify(after.status) || after.status!=="SENT" || result.sent!==1 || result.lostLease!==0) throw new Error("PRIVATE_DELIVERY_NOT_CONFIRMED");
    console.log(JSON.stringify({preflight:"ok",delivery:"confirmed",sent:result.sent}));
  }finally{await client.end();}
}
main().catch(()=>{console.error("PRIVATE_SHEETS_RUN_FAILED");process.exitCode=1;});
