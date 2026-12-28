import {afterAll,beforeAll,expect,inject,it} from "vitest";
import type {PoolClient} from "pg";
import {randomUUID} from "node:crypto";
import {cloneTestDb,destroyTestDb,resolveTestServer,type TestDb} from "./helpers/pg";
import {mkWorld,mkOrder,mkOrderItem,mkHold,mkAdmin,checkAtCommit,expectDbError} from "./helpers/fixtures";
import {PrismaPg} from "@prisma/adapter-pg";
import {PrismaClient} from "../../../src/generated/prisma/client";
import {getConfirmation} from "../../../src/server/booking/order-read";
import {bookingFixtures,testRing} from "./helpers/booking";
import {encryptPii} from "../../../src/server/lib/crypto/pii";
import {recordBankReceiptInTx,approveBankReceiptInTx} from "../../../src/server/booking/manual-transfer-settlement";
import {movePaidSeat} from "../../../src/server/admin/seat-move";
import {readOperationalBackup} from "../../../src/server/outbox/operational-backup";
import {adminDetail} from "../../../src/server/admin/queries";
import type {SqlExecutor} from "../../../src/server/db/sql";
let db:TestDb;
const ring=testRing("PII");
const sql=(c:PoolClient):SqlExecutor=>async<T>(s:string,p:unknown[])=>(await c.query(s,p)).rows as T[];
beforeAll(async()=>{db=await cloneTestDb(resolveTestServer(),inject("templateDb"));});
afterAll(async()=>{if(db)await destroyTestDb(db);});
async function paid(c:PoolClient,w:Awaited<ReturnType<typeof mkWorld>>,who:"u1"|"u2"="u1",source=w.s1a.id){
  const at=new Date(Date.now()-660000);
  const o=await mkOrder(c,who==="u1"?w.ref(w.u1,w.is1):w.ref(w.u2,w.is2),{
    payment_mode:"MANUAL_TRANSFER",total_amount:20000,discount_kind:"EARLY_BIRD",created_at:at,
    deposit_due_at:new Date(at.getTime()+600000),hold_expires_at:new Date(at.getTime()+1200000),
    customer_name:encryptPii(ring,"orders.customer_name","좌석 테스트"),
    customer_phone:encryptPii(ring,"orders.customer_phone","01012345678")});
  const i=await mkOrderItem(c,{orderId:o.id,sessionId:w.s1.id,sessionSeatId:source},{price:20000});
  await mkHold(c,{orderId:o.id,orderItemId:i.id,sessionSeatId:source});
  await c.query("UPDATE purchase_quotas SET counted_seats=1 WHERE identity_subject_id=$1 AND show_session_id=$2",[o.identity_subject_id,w.s1.id]);
  const admin=await mkAdmin(c);
  const receipt=await recordBankReceiptInTx(sql(c),admin.id,{accountAlias:"test-account",transactionReference:randomUUID(),amountWon:20000,receivedAt:new Date(Date.now()-120000).toISOString()});
  const sale=await approveBankReceiptInTx(sql(c),admin.id,o.id,receipt.receiptId,"test-account");
  if(sale.kind!=="sold")throw Error("test sale did not settle");
  return {o,i,admin,ticket:sale.tickets[0],source};
}
const input=(f:Awaited<ReturnType<typeof paid>>,target:string)=>({orderItemId:f.i.id,fromSeatId:f.source,toSeatId:target,reason:"고객 요청"});
it("moves a discounted paid seat atomically, reissues ticket and syncs admin/backup without changing money or quota",()=>db.rolledBack(async c=>{
  const w=await mkWorld(c),f=await paid(c,w);
  const financial=async()=> (await c.query("SELECT o.total_amount,o.discount_kind,o.confirmed_payment_id,o.paid_at,p.approved_amount,p.refunded_amount,q.counted_seats FROM orders o JOIN payments p ON p.id=o.confirmed_payment_id JOIN purchase_quotas q ON q.identity_subject_id=o.identity_subject_id AND q.show_session_id=o.show_session_id WHERE o.id=$1",[f.o.id])).rows[0];
  const before=await financial();
  const moved=await movePaidSeat(sql(c),f.o.id,input(f,w.s1b.id),f.admin.id);
  await checkAtCommit(c);
  expect(moved.ticketNumber).not.toBe(f.ticket.ticketNumber);
  expect(await financial()).toEqual(before);
  const {rows:[r]}=await c.query("SELECT i.session_seat_id,i.price,i.original_seat_label,t.session_seat_id AS ticket_seat,t.ticket_number,h.session_seat_id AS hold_seat,h.status AS hold_status FROM order_items i JOIN tickets t ON t.order_item_id=i.id JOIN seat_holds h ON h.order_item_id=i.id WHERE i.id=$1",[f.i.id]);
  expect(r).toMatchObject({session_seat_id:w.s1b.id,ticket_seat:w.s1b.id,hold_seat:w.s1b.id,price:"20000",original_seat_label:moved.from,ticket_number:moved.ticketNumber,hold_status:"CONVERTED"});
  expect((await c.query("SELECT status,sold_order_item_id FROM session_seats WHERE id=$1",[f.source])).rows[0]).toEqual({status:"AVAILABLE",sold_order_item_id:null});
  expect((await c.query("SELECT status,sold_order_item_id FROM session_seats WHERE id=$1",[w.s1b.id])).rows[0]).toEqual({status:"SOLD",sold_order_item_id:f.i.id});
  const detail=await adminDetail(sql(c),"orders",f.o.id,()=>ring,false,true);
  expect(detail).toMatchObject({items:[{sessionSeatId:w.s1b.id,ticketNumber:moved.ticketNumber}],seatMoves:[{from:moved.from,to:moved.to,reason:"고객 요청"}]});
  const backup=await readOperationalBackup(sql(c),ring);
  expect(backup.find(t=>t.name==="예매 명단")?.rows.find(row=>row[0]===f.o.order_number)?.slice(4,7)).toEqual([moved.from,moved.to,1]);
  expect(backup.find(t=>t.name==="좌석 현황")?.rows).toContainEqual(expect.arrayContaining([moved.to,"SOLD",f.o.order_number]));
  await expect(movePaidSeat(sql(c),f.o.id,input(f,w.s1c.id),f.admin.id)).rejects.toMatchObject({code:"INVALID_STATE_TRANSITION"});
  await expectDbError(c,"UPDATE order_items SET price=price+1 WHERE id=$1",[f.i.id],{code:"23001"});
  const back=await movePaidSeat(sql(c),f.o.id,{...input(f,w.s1a.id),fromSeatId:w.s1b.id},f.admin.id);
  expect(back.to).toBe(moved.from);
  expect((await c.query("SELECT original_seat_label FROM order_items WHERE id=$1",[f.i.id])).rows[0].original_seat_label).toBe(moved.from);
}));
it("rejects different session, held/blocked seats and used ticket without releasing the old seat",()=>db.rolledBack(async c=>{
  const w=await mkWorld(c),f=await paid(c,w);
  const reject=async(target:string)=>expect(movePaidSeat(sql(c),f.o.id,input(f,target),f.admin.id)).rejects.toMatchObject({code:"INVALID_STATE_TRANSITION"});
  await reject(w.s2a.id);
  await c.query("UPDATE session_seats SET status='BLOCKED' WHERE id=$1",[w.s1b.id]);await reject(w.s1b.id);
  const other=await mkOrder(c,w.ref(w.u2,w.is2));
  const item=await mkOrderItem(c,{orderId:other.id,sessionId:w.s1.id,sessionSeatId:w.s1c.id});
  await mkHold(c,{orderId:other.id,orderItemId:item.id,sessionSeatId:w.s1c.id});await reject(w.s1c.id);
  await c.query("UPDATE tickets SET status='USED',used_at=now() WHERE order_item_id=$1",[f.i.id]);await reject(w.s1b.id);
  expect((await c.query("SELECT status FROM session_seats WHERE id=$1",[f.source])).rows[0].status).toBe("SOLD");
}));
it("serializes competing seat moves: only one order can acquire the target",async()=>{
  const c=await db.pool.connect(); let a,b,w;
  try{await c.query("BEGIN");w=await mkWorld(c);a=await paid(c,w);b=await paid(c,w,"u2",w.s1b.id);await c.query("COMMIT");}catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}
  const move=async(f:Awaited<ReturnType<typeof paid>>)=>{const x=await db.pool.connect();try{await x.query("BEGIN");const r=await movePaidSeat(sql(x),f.o.id,input(f,w.s1c.id),f.admin.id);await x.query("COMMIT");return r;}catch(e){await x.query("ROLLBACK");throw e;}finally{x.release();}};
  const results=await Promise.allSettled([move(a),move(b)]);
  expect(results.filter(r=>r.status==="fulfilled")).toHaveLength(1);
  expect(results.filter(r=>r.status==="rejected")).toHaveLength(1);
  expect((await db.query("SELECT count(*)::int AS n FROM tickets WHERE session_seat_id=$1 AND status='ISSUED'",[w.s1c.id])).rows[0].n).toBe(1);
  const won=results[0].status==="fulfilled"?a:b, session=won===a?w.is1:w.is2;
  const prisma=new PrismaClient({adapter:new PrismaPg({connectionString:db.url})});
  try {
    const confirmation=await getConfirmation(bookingFixtures(db,()=>prisma,ring).txDeps(),{bindingHash:session.browser_binding_hash,identityHash:session.token_hash,accessHash:null},won.o.id,()=>ring);
    expect(confirmation.confirmation).toMatchObject({totalAmount:20000,validTicketAmount:20000,items:[{sessionSeatId:w.s1c.id,price:20000,ticketNumber:expect.not.stringMatching(won.ticket.ticketNumber)}]});
  } finally {await prisma.$disconnect();}
});
