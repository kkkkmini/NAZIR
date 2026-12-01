import { requeueDeadOutbox,listDeadOutbox } from "../../../src/server/admin/outbox-admin";
import { mkAdmin } from "./helpers/fixtures";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import { MockMirrorAdapter, type MirrorAdapter } from "../../../src/server/outbox/adapter";
import { RecoverableOutboxRepository } from "../../../src/server/outbox/failure-repository";
import { runOutboxBatch } from "../../../src/server/outbox/worker";
import type { SqlExecutor } from "../../../src/server/db/sql";
import { cloneTestDb, destroyTestDb, resolveTestServer, type TestDb } from "./helpers/pg";

let db: TestDb;
let repo: RecoverableOutboxRepository;
const policy = {leaseMs:60000,maxAttempts:2,baseDelayMs:60000,maxDelayMs:120000};
const payload = {orderNumber:"NZ-202611-000001",status:"PENDING",showSessionId:"12345678-1234-1234-1234-123456789012",seatCount:1,totalAmount:40000,holdExpiresAt:"2026-11-29T00:07:00.000Z"};
const failing: MirrorAdapter = {async apply() {throw new Error("private");}};
beforeAll(async () => {
  db = await cloneTestDb(resolveTestServer(), inject("templateDb"));
  const sql: SqlExecutor = async <T>(q: string, params: unknown[]) => (await db.query(q, params)).rows as T[];
  repo = new RecoverableOutboxRepository(sql);
});
afterAll(async () => { await destroyTestDb(db); });
beforeEach(async () => {
  await db.query("DELETE FROM review_cases WHERE case_type = 'OUTBOX_DEAD'");
  await db.query("DELETE FROM outbox_events");
});
async function event() {
  const {rows} = await db.query<{id:string}>(
    "INSERT INTO outbox_events(event_type,aggregate_type,aggregate_id,aggregate_version,payload,status) VALUES ('ORDER_CREATED','ORDER',$1,1,$2::jsonb,'PENDING') RETURNING id",
    [randomUUID(),JSON.stringify(payload)],
  );
  return rows[0].id;
}
async function row(id: string) {
  return (await db.query("SELECT status, attempt_count, last_error, locked_by, locked_until, next_retry_at, sent_at FROM outbox_events WHERE id=$1",[id])).rows[0];
}
async function due(id: string) {
  await db.query("UPDATE outbox_events SET next_retry_at=now()-interval '1 second' WHERE id=$1",[id]);
}
async function expire(id: string) {
  await db.query("UPDATE outbox_events SET locked_until=now()-interval '1 second' WHERE id=$1",[id]);
}
describe("OUT-03/05/06/07: DB retry and delivery", () => {
  it("sets a DB-clock retry delay, then DEAD and one sanitized review case", async () => {
    const id = await event();
    expect(await runOutboxBatch(repo,failing,policy,5)).toMatchObject({claimed:1,retry:1});
    expect(await row(id)).toMatchObject({status:"RETRY",attempt_count:1,last_error:"MIRROR_WRITE_FAILED",locked_by:null,locked_until:null});
    const {rows} = await db.query("SELECT next_retry_at > now() + interval '50 seconds' AS delayed FROM outbox_events WHERE id=$1",[id]);
    expect(rows[0].delayed).toBe(true);
    expect((await runOutboxBatch(repo,failing,policy,5)).claimed).toBe(0);
    await due(id);
    expect(await runOutboxBatch(repo,failing,policy,5)).toMatchObject({dead:1});
    expect(await row(id)).toMatchObject({status:"DEAD",attempt_count:2,next_retry_at:null});
    const cases = (await db.query("SELECT status, detail FROM review_cases WHERE case_type='OUTBOX_DEAD' AND dedupe_key=$1",["outbox:"+id])).rows;
    expect(cases).toEqual([{status:"OPEN",detail:{eventId:id,reason:"MIRROR_WRITE_FAILED"}}]);
    // Simulates an authorized requeue without creating a duplicate open case.
    await db.query("UPDATE outbox_events SET status='PENDING', attempt_count=1 WHERE id=$1",[id]);
    await runOutboxBatch(repo,failing,policy,5);
    expect((await db.query("SELECT id FROM review_cases WHERE dedupe_key=$1",["outbox:"+id])).rows).toHaveLength(1);
  });
  it("recovers a crash after mirror write without duplicate rows", async () => {
    const id = await event();
    const first = (await repo.claim(policy))!;
    const mirror = new MockMirrorAdapter();
    const {projectOrderEvent} = await import("../../../src/server/outbox/projection");
    await mirror.apply(projectOrderEvent(first.eventType,first.version,first.payload));
    await expire(id);
    expect(await runOutboxBatch(repo,mirror,policy,5)).toMatchObject({sent:1});
    expect(mirror.read(payload.orderNumber)?.version).toBe(BigInt(1));
    expect(await row(id)).toMatchObject({status:"SENT",attempt_count:2,locked_by:null});
    expect(await repo.complete(first,"SENT")).toBe(false);
  });
  it("opens a review after the last lease expires, without calling the mirror again", async () => {
    const id = await event();
    const one = {...policy,maxAttempts:1};
    await repo.claim(one);
    await expire(id);
    const mirror: MirrorAdapter = {async apply() {throw new Error("should not run");}};
    expect(await runOutboxBatch(repo,mirror,one,5)).toMatchObject({dead:1});
    expect(await row(id)).toMatchObject({status:"DEAD",attempt_count:1,last_error:"LEASE_ATTEMPTS_EXHAUSTED"});
  });
  it("rolls back DEAD if review insertion fails", async () => {
    const id = await event();
    const claimed = (await repo.claim(policy))!;
    await db.query("CREATE FUNCTION test_outbox_review_fail() RETURNS trigger LANGUAGE plpgsql AS $outbox$ BEGIN RAISE EXCEPTION 'test'; END; $outbox$");
    await db.query("CREATE TRIGGER test_outbox_review_fail BEFORE INSERT ON review_cases FOR EACH ROW EXECUTE FUNCTION test_outbox_review_fail()");
    try {
      await expect(repo.fail(claimed,{kind:"DEAD",code:"MIRROR_WRITE_FAILED"})).rejects.toThrow();
      expect(await row(id)).toMatchObject({status:"PROCESSING",locked_by:claimed.leaseToken});
    } finally {
      await db.query("DROP TRIGGER test_outbox_review_fail ON review_cases");
      await db.query("DROP FUNCTION test_outbox_review_fail()");
    }
    expect(await repo.fail(claimed,{kind:"DEAD",code:"MIRROR_WRITE_FAILED"})).toBe(true);
  });
  it("cannot write a retry or DEAD case with a stale lease", async () => {
    const id = await event();
    const first = (await repo.claim(policy))!;
    await expire(id);
    const second = (await repo.claim(policy))!;
    expect(await repo.fail(first,{kind:"RETRY",code:"MIRROR_WRITE_FAILED",delayMs:1000})).toBe(false);
    expect(await repo.fail(first,{kind:"DEAD",code:"MIRROR_WRITE_FAILED"})).toBe(false);
    expect((await db.query("SELECT id FROM review_cases WHERE dedupe_key=$1",["outbox:"+id])).rows).toHaveLength(0);
    expect(await row(id)).toMatchObject({status:"PROCESSING",locked_by:second.leaseToken});
  });
});

describe("F06 authorized retry transaction",()=>{
  it("preserves original event and records prior attempt cycle, then sends once",async()=>{
    const id=await event(), admin=await mkAdmin(db);
    await runOutboxBatch(repo,failing,{...policy,maxAttempts:1},1);
    const before=(await db.query("SELECT payload,aggregate_version FROM outbox_events WHERE id=$1",[id])).rows[0];
    const c=await db.pool.connect();
    try {
      await c.query("BEGIN");
      const tx:SqlExecutor=async <T>(q:string,p:unknown[])=>(await c.query(q,p)).rows as T[];
      expect(await listDeadOutbox(tx,10)).toHaveLength(1);
      await requeueDeadOutbox(tx,id,admin.id,"장애 복구 확인");
      await c.query("COMMIT");
    }catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}
    expect((await db.query("SELECT payload,aggregate_version FROM outbox_events WHERE id=$1",[id])).rows[0]).toEqual(before);
    expect(await row(id)).toMatchObject({status:"PENDING",attempt_count:0});
    expect((await db.query("SELECT before_data FROM admin_audit_logs WHERE target_id=$1",[id])).rows[0].before_data).toMatchObject({attemptCount:1,failureCode:"MIRROR_WRITE_FAILED"});
    expect(await runOutboxBatch(repo,new MockMirrorAdapter(),policy,1)).toMatchObject({sent:1});
    expect(await row(id)).toMatchObject({status:"SENT",attempt_count:1});
    expect((await db.query("SELECT status,resolution_action,resolved_at FROM review_cases WHERE dedupe_key=$1",["outbox:"+id])).rows[0]).toMatchObject({status:"RESOLVED",resolution_action:"OUTBOX_DELIVERED",resolved_at:expect.any(Date)});
  });
});

it("approved operational retry policy uses eight attempts before DEAD (isolated mock mirror)",async()=>{
 const {APPROVED_SHEETS_RETRY_POLICY:p}=await import("../../../src/server/outbox/retry");
 const id=await event();
 for(let i=1;i<=8;i++){
  const result=await runOutboxBatch(repo,failing,p,1);
  expect(result).toMatchObject(i===8?{dead:1}:{retry:1});
  expect(await row(id)).toMatchObject({attempt_count:i,status:i===8?"DEAD":"RETRY"});
  if(i<8)await due(id);
 }
});


describe("F06 durable append-only delivery journal",()=>{
  it("records each retry and final outcome without resetting history on operator requeue",async()=>{
    const id=await event(),admin=await mkAdmin(db);
    await runOutboxBatch(repo,failing,policy,1);
    await due(id);
    await runOutboxBatch(repo,failing,policy,1);
    const history=async()=>(await db.query("SELECT phase,attempt_count,failure_code FROM outbox_attempt_logs WHERE event_id=$1 ORDER BY created_at,id",[id])).rows;
    const initial=await history();
    expect(initial.map(x=>x.phase)).toEqual(["CLAIMED","RETRY","CLAIMED","DEAD"]);
    const c=await db.pool.connect();
    try{await c.query("BEGIN");const tx:SqlExecutor=async <T>(q:string,p:unknown[])=>(await c.query(q,p)).rows as T[];await requeueDeadOutbox(tx,id,admin.id,"재전송 확인");await c.query("COMMIT");}
    catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}
    await runOutboxBatch(repo,new MockMirrorAdapter(),policy,1);
    const all=await history();
    expect(all.slice(0,4)).toEqual(initial);
    expect(all.slice(4).map(x=>x.phase)).toEqual(["CLAIMED","SENT"]);
    await expect(db.query("UPDATE outbox_attempt_logs SET attempt_count=99 WHERE event_id=$1",[id])).rejects.toThrow();
    await expect(db.query("DELETE FROM outbox_attempt_logs WHERE event_id=$1",[id])).rejects.toThrow();
  });
  it("records expired claims and fences stale completions",async()=>{
    const id=await event(),first=(await repo.claim(policy))!;
    await expire(id);
    const second=(await repo.claim(policy))!;
    expect(await repo.complete(first,"SENT")).toBe(false);
    expect(await repo.complete(second,"SENT")).toBe(true);
    const rows=(await db.query("SELECT phase,lease_token FROM outbox_attempt_logs WHERE event_id=$1",[id])).rows;
    expect(rows).toHaveLength(4);
    expect(rows).toEqual(expect.arrayContaining([{phase:"CLAIMED",lease_token:first.leaseToken},{phase:"LEASE_EXPIRED",lease_token:first.leaseToken},{phase:"CLAIMED",lease_token:second.leaseToken},{phase:"SENT",lease_token:second.leaseToken}]));
  });
});
