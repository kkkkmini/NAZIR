import {afterAll,beforeAll,describe,expect,inject,it} from "vitest";
import type {PoolClient} from "pg";
import {cloneTestDb,destroyTestDb,resolveTestServer,type TestDb} from "../schema/helpers/pg";
import {mkWorld,mkAdmin,mkOrder,mkOrderItem,mkTicket,confirmOrder,update} from "../schema/helpers/fixtures";
import type {SqlExecutor} from "../../../src/server/db/sql";
import {inspectOnlineTicket,admitOnlineTicket,readOnlineAdmissionRoster} from "../../../src/server/admission/online-tickets";

let db:TestDb;
beforeAll(async()=>{db=await cloneTestDb(resolveTestServer(),inject("templateDb"));});
afterAll(async()=>{if(db)await destroyTestDb(db);});
const exec=(c:PoolClient):SqlExecutor=>async<T>(sql:string,params:unknown[]) => (await c.query(sql,params)).rows as T[];
async function fixture(c:PoolClient){
 const w=await mkWorld(c),a=await mkAdmin(c);
 const o=await mkOrder(c,w.ref(w.u1,w.is1));
 const i=await mkOrderItem(c,{orderId:o.id,sessionId:w.s1.id,sessionSeatId:w.s1a.id});
 await confirmOrder(c,o);
 await update(c,"session_seats",w.s1a.id,{status:"SOLD",sold_order_item_id:i.id});
 const t=await mkTicket(c,{orderItemId:i.id,sessionSeatId:w.s1a.id});
 return {w,a,t};
}
describe("online admission core",()=>{
 it("rejects wrong session, admits once, and derives current attendance without PII",()=>db.rolledBack(async c=>{
  const {w,a,t}=await fixture(c);const tx=exec(c);
  expect(await inspectOnlineTicket(tx,w.s2.id,t.ticket_number)).toMatchObject({state:"WRONG_SESSION"});
  expect(await admitOnlineTicket(tx,a.id,w.s2.id,t.ticket_number)).toMatchObject({changed:false});
  expect(await readOnlineAdmissionRoster(tx,w.s1.id)).toMatchObject({issued:1,admitted:0,notAdmitted:1});
  expect(await admitOnlineTicket(tx,a.id,w.s1.id,t.ticket_number)).toMatchObject({state:"ADMITTED",changed:true});
  expect(await admitOnlineTicket(tx,a.id,w.s1.id,t.ticket_number)).toMatchObject({state:"ALREADY_ADMITTED",changed:false});
  expect(await readOnlineAdmissionRoster(tx,w.s1.id)).toMatchObject({issued:1,admitted:1,notAdmitted:0});
  expect((await c.query("SELECT count(*)::int AS n FROM admin_audit_logs WHERE target_id=$1 AND action='FIELD_ADMIT_ONLINE'",[t.id])).rows[0].n).toBe(1);
 }));
 it("never admits a void ticket or a canceled session",()=>db.rolledBack(async c=>{
  const {w,a,t}=await fixture(c);const tx=exec(c);
  await update(c,"show_sessions",w.s1.id,{sales_status:"CANCELED"});
  expect(await admitOnlineTicket(tx,a.id,w.s1.id,t.ticket_number)).toMatchObject({state:"CANCELED_SESSION",changed:false});
  await update(c,"show_sessions",w.s1.id,{sales_status:"ON_SALE"});
  await update(c,"tickets",t.id,{status:"VOID",voided_at:new Date()});
  expect(await admitOnlineTicket(tx,a.id,w.s1.id,t.ticket_number)).toMatchObject({state:"INVALID",changed:false});
  expect(await readOnlineAdmissionRoster(tx,w.s1.id)).toMatchObject({issued:0,admitted:0,notAdmitted:0});
 }));
});
