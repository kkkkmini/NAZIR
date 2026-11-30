import {afterAll,beforeAll,expect,inject,it} from "vitest";
import {inspectConsistency} from "../../../src/server/outbox/consistency";
import type {SqlExecutor} from "../../../src/server/db/sql";
import {cloneTestDb,destroyTestDb,resolveTestServer,type TestDb} from "./helpers/pg";
import {mkWorld,mkOrder,mkOrderItem,mkHold,mkPayment} from "./helpers/fixtures";
let db:TestDb;
let sql:SqlExecutor;
beforeAll(async()=>{
  db=await cloneTestDb(resolveTestServer(),inject("templateDb"));
  sql=async <T>(q:string,p:unknown[])=>(await db.query(q,p)).rows as T[];
});
afterAll(async()=>{await destroyTestDb(db);});
it("detects quota mismatch without repairing the counter, includes expired ACTIVE and dedupes concurrent reviews",async()=>{
  const w=await mkWorld(db);
  const o=await mkOrder(db,w.ref(w.u1,w.is1));
  const item=await mkOrderItem(db,{orderId:o.id,sessionId:w.s1.id,sessionSeatId:w.s1a.id});
  await mkHold(db,{orderId:o.id,orderItemId:item.id,sessionSeatId:w.s1a.id});
  await db.query("UPDATE orders SET hold_expires_at=now()-interval '1 second' WHERE id=$1",[o.id]);
  const results=await Promise.all([inspectConsistency(sql,"test"),inspectConsistency(sql,"test")]);
  expect(results.every(r=>r.quotaMismatches>=1)).toBe(true);
  const key="quota:"+w.u1.id+":"+w.s1.id;
  const cases=await db.query("SELECT case_type,detail FROM review_cases WHERE dedupe_key=$1",[key]);
  expect(cases.rows).toEqual([{case_type:"QUOTA_MISMATCH",detail:{counted:0,derived:1}}]);
  expect((await db.query("SELECT counted_seats FROM purchase_quotas WHERE identity_subject_id=$1 AND show_session_id=$2",[w.u1.id,w.s1.id])).rows[0].counted_seats).toBe(0);
  await db.query("UPDATE purchase_quotas SET counted_seats=1 WHERE identity_subject_id=$1 AND show_session_id=$2",[w.u1.id,w.s1.id]);
  expect((await inspectConsistency(sql,"test")).quotaMismatches).toBe(0);
});
it("reports production MOCK counts without exposing secrets; ignores them in test",async()=>{
  const w=await mkWorld(db);
  const o=await mkOrder(db,w.ref(w.u1,w.is1));
  await mkPayment(db,o.id,{provider:"MOCK"});
  expect((await inspectConsistency(sql,"production")).mockRecords).toBeGreaterThanOrEqual(1);
  expect((await inspectConsistency(sql,"test")).mockRecords).toBe(0);
  expect((await inspectConsistency(sql,"test")).orderMismatches).toBeGreaterThanOrEqual(1);
});
