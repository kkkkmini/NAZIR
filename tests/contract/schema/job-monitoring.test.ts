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
