import {afterAll,beforeAll,describe,expect,inject,it} from "vitest";
import {cloneTestDb,destroyTestDb,resolveTestServer,type TestDb} from "./helpers/pg";
import type {SqlExecutor} from "../../../src/server/db/sql";
import {startJobRun,finishJobRun,inspectJobHealth} from "../../../src/server/jobs/monitoring";
const server=resolveTestServer();let db:TestDb;
const sql:SqlExecutor=async<T>(q:string,p:unknown[]):Promise<T[]>=>(await db.query(q,p)).rows as T[];
beforeAll(async()=>{db=await cloneTestDb(server,inject("templateDb"));});
afterAll(async()=>{await destroyTestDb(db);});
describe("F07 job monitoring",()=>{
  it("detects missed execution once, then detects a new failure after verified success",async()=>{
    const [{since}]=await sql<{since:Date}>("SELECT now()-interval '10 minutes' AS since",[]);
    const first=await Promise.all([inspectJobHealth(sql,"recover-payments",since),inspectJobHealth(sql,"recover-payments",since)]);
    expect(first.every(x=>x.missing)).toBe(true);
    expect(first.filter(x=>x.alertCreated)).toHaveLength(1);
    const id=await startJobRun(sql,"recover-payments");
    expect(await finishJobRun(sql,id,"SUCCESS")).toBe(true);
    expect(await finishJobRun(sql,id,"FAILED")).toBe(false);
    expect(await inspectJobHealth(sql,"recover-payments",since)).toMatchObject({missing:false,failed:false,alertCreated:false});
    const next=await startJobRun(sql,"recover-payments");
    expect(await finishJobRun(sql,next,"FAILED")).toBe(true);
    expect(await inspectJobHealth(sql,"recover-payments",since)).toMatchObject({failed:true,alertCreated:true});
    expect(await inspectJobHealth(sql,"recover-payments",since)).toMatchObject({failed:true,alertCreated:false});
    expect((await sql<{n:number}>("SELECT count(*)::int n FROM operational_alerts WHERE code='JOB_UNHEALTHY'",[]))[0].n).toBe(2);
    await expect(sql("UPDATE operational_alerts SET severity='WARN' RETURNING id",[])).rejects.toThrow();
  });
  it("older overlapping failure cannot override a later successful run",async()=>{
    const [{since}]=await sql<{since:Date}>("SELECT now()-interval '1 minute' AS since",[]);
    const stale=await startJobRun(sql,"expire-orders"),fresh=await startJobRun(sql,"expire-orders");
    await finishJobRun(sql,fresh,"SUCCESS");await finishJobRun(sql,stale,"FAILED");
    expect(await inspectJobHealth(sql,"expire-orders",since)).toMatchObject({missing:false,failed:false,alertCreated:false});
  });
  it("does not alarm before explicit activation",async()=>{
    const [{since}]=await sql<{since:Date}>("SELECT now()+interval '1 hour' AS since",[]);
    expect(await inspectJobHealth(sql,"check-consistency",since)).toMatchObject({missing:false,failed:false,alertCreated:false});
  });
});

import {enqueueAlerts,claimAlert,finishAlert,runAlertDelivery} from "../../../src/server/jobs/alert-delivery";
import {recordReportAudit} from "../../../src/server/outbox/report-audit";
import type {ReportScope} from "../../../src/server/outbox/scoped-reconciliation";
it("alert delivery uses a stable id and fences a crashed claim, no acknowledgement on mismatch",async()=>{
 const [{since}]=await sql<{since:Date}>("SELECT clock_timestamp() AS since",[]);
 const [{id}]=await sql<{id:string}>("INSERT INTO operational_alerts(code,dedupe_key,severity) VALUES('REVIEW_CRITICAL','test-alert-delivery','CRITICAL') RETURNING id",[]);
 const p={activeSince:since.toISOString(),batchSize:1,maxAttempts:3,leaseMs:60000,retryMs:1000};
 expect(await enqueueAlerts(sql,p)).toBe(1);
 const c=(await claimAlert(sql,p))!;
 expect(c.id).toBe(id);expect(await claimAlert(sql,p)).toBeNull();
 await sql("UPDATE operational_alert_deliveries SET locked_until=now()-interval '1 second' WHERE alert_id=$1 RETURNING alert_id",[id]);
 const fresh=(await claimAlert(sql,p))!;
 expect(fresh.attempt).toBe(2);expect(await finishAlert(sql,c,"SENT",1000)).toBe(false);
 expect(await finishAlert(sql,fresh,"RETRY",1000)).toBe(true);
 await sql("UPDATE operational_alert_deliveries SET next_attempt_at=now()-interval '1 second' WHERE alert_id=$1 RETURNING alert_id",[id]);
 const seen:string[]=[];
 const result=await runAlertDelivery(sql,{send:async(m,k)=>{seen.push(k);expect(Object.keys(m).sort()).toEqual(["code","createdAt","id","severity"]);return {acknowledgedId:id};}},p);
 expect(result).toMatchObject({sent:1,claimed:1});
 expect(seen).toEqual(["nazir-alert:"+id]);
 expect(await claimAlert(sql,p)).toBeNull();
 expect((await sql("SELECT status,attempt_count FROM operational_alert_deliveries WHERE alert_id=$1",[id]))[0]).toEqual({status:"SENT",attempt_count:3});
});
it("record report counts and one critical intent per scope without storing external keys",async()=>{
 const scope:ReportScope={provider:"MOCK",merchantId:"mock_mid",from:"2026-12-01T00:00:00.000Z",to:"2026-12-02T00:00:00.000Z"};
 const port={read:async()=>({scope,complete:true,entries:[{provider:"MOCK" as const,merchantId:"mock_mid",providerPaymentId:"external-secret",merchantPaymentRef:"external-ref",approvedAmount:BigInt(10000),canceledAmount:BigInt(0),currency:"KRW"}]})};
 const first=await recordReportAudit(sql,port,scope,10);
 expect(first).toMatchObject({reportEntries:1,matchedLedgerRows:0,issues:{UNMATCHED_APPROVAL:1},alertCreated:true});
 expect((await recordReportAudit(sql,port,scope,10)).alertCreated).toBe(false);
 const rows=await sql("SELECT * FROM pg_reconciliation_runs WHERE id=$1",[first.runId]);
 expect(JSON.stringify(rows)).not.toMatch(/external-secret|external-ref|mock_mid/);
 await expect(sql("DELETE FROM pg_reconciliation_runs WHERE id=$1 RETURNING id",[first.runId])).rejects.toThrow();
});
