import { afterAll,beforeAll,describe,expect,inject,it } from 'vitest';
import { cloneTestDb,destroyTestDb,resolveTestServer,type TestDb } from '../schema/helpers/pg';
import { mkWorld,mkAdmin,mkOrder,mkOrderItem,mkHold,mkPayment } from '../schema/helpers/fixtures';
import { adminDetail,adminSessionSeats,listAdmin,parseList,parseMockContactSearch,searchMockContacts } from '../../../src/server/admin/queries';
import {readManualHealth} from "../../../src/server/admin/manual-transfer-health";
import {setManualTestSales} from "../../../src/server/admin/manual-transfer-sales";
import {readManualWorkCounts} from "../../../src/server/admin/manual-transfer-worklist";
import { changeSeat } from '../../../src/server/admin/seat-mutations';
import { encryptPii } from '../../../src/server/lib/crypto/pii';
import type { SqlExecutor } from '../../../src/server/db/sql';
import type { PoolClient } from 'pg';
let db:TestDb;
const keys={name:'test',currentVersion:'v1',keys:new Map([['v1',Buffer.alloc(32,8)]])};
beforeAll(async()=>{db=await cloneTestDb(resolveTestServer(),inject('templateDb'));});
afterAll(async()=>{if(db)await destroyTestDb(db);});
const exec=(c:PoolClient):SqlExecutor=>async <T>(sql:string,params:unknown[]) => (await c.query(sql,params)).rows as T[];
describe('admin reads and seat mutation in PostgreSQL',()=>{
  it('lists orders with masked PII, exact money and joined details',()=>db.rolledBack(async c=>{
    const w=await mkWorld(c);const o=await mkOrder(c,w.ref(w.u1,w.is1),{customer_name:encryptPii(keys,'orders.customer_name','홍길동'),customer_phone:encryptPii(keys,'orders.customer_phone','01012345678')});
    const i=await mkOrderItem(c,{orderId:o.id,sessionId:w.s1.id,sessionSeatId:w.s1a.id});await mkHold(c,{orderId:o.id,orderItemId:i.id,sessionSeatId:w.s1a.id});await mkPayment(c,o.id);
    const p=await listAdmin(exec(c),'orders',parseList('orders',new URLSearchParams({orderNumber:o.order_number})),()=>keys);
    expect(p.items).toHaveLength(1);expect(p.items[0]).toMatchObject({id:o.id,customerName:'홍**',customerPhone:'*******5678',totalAmount:'100000'});expect(p.items[0]).not.toHaveProperty('customer_phone');
    const detail=await adminDetail(exec(c),'orders',o.id,()=>keys);expect(detail).toMatchObject({items:[{id:i.id,holdStatus:'ACTIVE'}],payments:[{status:'READY',requestedAmount:'100000'}]});expect(JSON.stringify(detail)).not.toContain('return_nonce_hash');
  }));
  it('separates live holds from displayed availability',()=>db.rolledBack(async c=>{
    const w=await mkWorld(c);const o=await mkOrder(c,w.ref(w.u1,w.is1),{hold_expires_at:new Date(Date.now()-60_000)});const i=await mkOrderItem(c,{orderId:o.id,sessionId:w.s1.id,sessionSeatId:w.s1a.id});await mkHold(c,{orderId:o.id,orderItemId:i.id,sessionSeatId:w.s1a.id});
    const p=await adminSessionSeats(exec(c),w.s1.id);expect(p.seats).toContainEqual(expect.objectContaining({id:w.s1a.id,status:'AVAILABLE',displayStatus:'AVAILABLE',hasLiveHold:true}));
  }));
  it('blocks and unblocks once each with atomic audit and status logs',()=>db.rolledBack(async c=>{
    const w=await mkWorld(c),a=await mkAdmin(c);const tx=exec(c);
    expect((await changeSeat(tx,w.s1a.id,'SEAT_BLOCK',a.id,'operator block')).changed).toBe(true);expect((await changeSeat(tx,w.s1a.id,'SEAT_BLOCK',a.id,'operator block')).changed).toBe(false);
    const blocked=await adminSessionSeats(tx,w.s1.id);expect(blocked.seats).toContainEqual(expect.objectContaining({id:w.s1a.id,blockKind:'OPERATOR',blockReason:'operator block',blockedAt:expect.anything(),blockedBy:expect.any(String)}));
    expect((await changeSeat(tx,w.s1a.id,'SEAT_UNBLOCK',a.id,'approved')).changed).toBe(true);
    expect((await adminSessionSeats(tx,w.s1.id)).seats).toContainEqual(expect.objectContaining({id:w.s1a.id,blockReason:null,blockedAt:null,blockedBy:null}));
    expect((await c.query("SELECT after_data->>'reason' AS reason FROM admin_audit_logs WHERE target_id=$1 AND action='SEAT_UNBLOCK'",[w.s1a.id])).rows).toEqual([{reason:'approved'}]);
    expect((await c.query('SELECT id FROM admin_audit_logs WHERE target_id=$1',[w.s1a.id])).rowCount).toBe(2);expect((await c.query('SELECT id FROM seat_status_logs WHERE session_seat_id=$1',[w.s1a.id])).rowCount).toBe(2);
  }));
  it('refuses active holds without touching seat or audit',()=>db.rolledBack(async c=>{
    const w=await mkWorld(c),a=await mkAdmin(c);const o=await mkOrder(c,w.ref(w.u1,w.is1));const i=await mkOrderItem(c,{orderId:o.id,sessionId:w.s1.id,sessionSeatId:w.s1a.id});await mkHold(c,{orderId:o.id,orderItemId:i.id,sessionSeatId:w.s1a.id});
    await expect(changeSeat(exec(c),w.s1a.id,'SEAT_BLOCK',a.id)).rejects.toMatchObject({code:'INVALID_STATE_TRANSITION'});expect((await c.query('SELECT status FROM session_seats WHERE id=$1',[w.s1a.id])).rows[0].status).toBe('AVAILABLE');expect((await c.query('SELECT id FROM admin_audit_logs WHERE target_id=$1',[w.s1a.id])).rowCount).toBe(0);
  }));
  it('rolls back seat and status log when audit insert fails',()=>db.rolledBack(async c=>{
    const w=await mkWorld(c),a=await mkAdmin(c);await c.query('SAVEPOINT before_block');
    const tx:SqlExecutor=async <T>(sql:string,params:unknown[])=>{if(sql.includes('INSERT INTO admin_audit_logs'))await c.query('SELECT 1/0');return exec(c)<T>(sql,params);};
    await expect(changeSeat(tx,w.s1a.id,'SEAT_BLOCK',a.id)).rejects.toThrow();await c.query('ROLLBACK TO SAVEPOINT before_block');
    expect((await c.query('SELECT status FROM session_seats WHERE id=$1',[w.s1a.id])).rows[0].status).toBe('AVAILABLE');expect((await c.query('SELECT id FROM seat_status_logs WHERE session_seat_id=$1',[w.s1a.id])).rowCount).toBe(0);
  }));
});

describe('seat lock competition',()=>{
  it('a committed hold wins against a concurrent block',async()=>{
    const w=await mkWorld(db),a=await mkAdmin(db),o=await mkOrder(db,w.ref(w.u1,w.is1));const i=await mkOrderItem(db,{orderId:o.id,sessionId:w.s1.id,sessionSeatId:w.s1a.id});
    const holder=await db.pool.connect(),blocker=await db.pool.connect();
    try{
      await holder.query('BEGIN');await blocker.query('BEGIN');
      await holder.query('SELECT id FROM session_seats WHERE id=$1 FOR UPDATE',[w.s1a.id]);await mkHold(holder,{orderId:o.id,orderItemId:i.id,sessionSeatId:w.s1a.id});
      const attempt=changeSeat(exec(blocker),w.s1a.id,'SEAT_BLOCK',a.id).then(()=>null,e=>e);
      await holder.query('COMMIT');expect(await attempt).toMatchObject({code:'INVALID_STATE_TRANSITION'});await blocker.query('ROLLBACK');
      expect((await db.query('SELECT status FROM session_seats WHERE id=$1',[w.s1a.id])).rows[0].status).toBe('AVAILABLE');
    }finally{await holder.query('ROLLBACK');await blocker.query('ROLLBACK');holder.release();blocker.release();}
  });
  it('a committed block wins against a concurrent hold insertion',async()=>{
    const w=await mkWorld(db),a=await mkAdmin(db),o=await mkOrder(db,w.ref(w.u1,w.is1));const i=await mkOrderItem(db,{orderId:o.id,sessionId:w.s1.id,sessionSeatId:w.s1a.id});
    const holder=await db.pool.connect(),blocker=await db.pool.connect();
    try{
      await holder.query('BEGIN');await blocker.query('BEGIN');await changeSeat(exec(blocker),w.s1a.id,'SEAT_BLOCK',a.id);
      const attempt=mkHold(holder,{orderId:o.id,orderItemId:i.id,sessionSeatId:w.s1a.id}).then(()=>null,e=>e);
      await blocker.query('COMMIT');expect(await attempt).toMatchObject({code:'23514'});await holder.query('ROLLBACK');
      expect((await db.query('SELECT status FROM session_seats WHERE id=$1',[w.s1a.id])).rows[0].status).toBe('BLOCKED');
      expect((await db.query('SELECT id FROM seat_holds WHERE session_seat_id=$1',[w.s1a.id])).rowCount).toBe(0);
    }finally{await holder.query('ROLLBACK');await blocker.query('ROLLBACK');holder.release();blocker.release();}
  });
});

it('does not reopen a blocked seat lacking both reserve approval and operator history',()=>db.rolledBack(async c=>{const w=await mkWorld(c),a=await mkAdmin(c);await c.query("UPDATE session_seats SET status='BLOCKED',reserve_release_eligible=false WHERE id=$1",[w.s1a.id]);await expect(changeSeat(exec(c),w.s1a.id,'SEAT_UNBLOCK',a.id,'no approval')).rejects.toMatchObject({details:{reason:'RESERVE_NOT_APPROVED'}});}));

it('finds encrypted mock contacts across DB rows before paging and filters by session',()=>db.rolledBack(async c=>{
 const w=await mkWorld(c);
 const name=encryptPii(keys,'orders.customer_name','검수고객');
 const a=await mkOrder(c,w.ref(w.u1,w.is1),{customer_name:name,customer_phone:encryptPii(keys,'orders.customer_phone','01012345678')});
 await mkOrder(c,w.ref(w.u2,w.is2,w.s2),{customer_name:name,customer_phone:encryptPii(keys,'orders.customer_phone','01012345679')});
 const p=parseMockContactSearch({q:'검수',sessionId:w.s1.id,limit:1});
 const result=await searchMockContacts(exec(c),p.query,p.params,()=>keys);
 expect(result.items).toEqual([expect.objectContaining({id:a.id,customerName:'검수고객',contactUnmasked:true})]);expect(result.hasMore).toBe(false);
 const phone=parseMockContactSearch({q:'5678'});expect((await searchMockContacts(exec(c),phone.query,phone.params,()=>keys)).items.map(x=>x.id)).toEqual([a.id]);
}));

it("isolated manual contact search and work counts exclude PG and preserve masked default",()=>db.rolledBack(async c=>{
 const w=await mkWorld(c),at=new Date(Date.now()-1260000);
 const encrypted={customer_name:encryptPii(keys,"orders.customer_name","테스트관리"),customer_phone:encryptPii(keys,"orders.customer_phone","01012345678")};
 const order=await mkOrder(c,w.ref(w.u1,w.is1),{...encrypted,payment_mode:"MANUAL_TRANSFER",created_at:at,deposit_due_at:new Date(at.getTime()+600000),hold_expires_at:new Date(at.getTime()+1200000)});
 await mkOrder(c,w.ref(w.u2,w.is2),encrypted);
 const p=parseList("orders",new URLSearchParams());
 expect((await searchMockContacts(exec(c),"테스트관리",p,()=>keys,true)).items).toEqual([expect.objectContaining({id:order.id,customerName:"테스트관리",contactUnmasked:true})]);
 expect(await adminDetail(exec(c),"orders",order.id,()=>keys)).toMatchObject({customerName:"테****"});
 expect(await adminDetail(exec(c),"orders",order.id,()=>keys,false,true)).toMatchObject({customerName:"테스트관리",paymentMode:"MANUAL_TRANSFER"});
 expect(await readManualWorkCounts(exec(c))).toMatchObject({pending:1,due:1,reported:0,unresolved:0,refunds:0,requests:0});
}));

it("manual session pause/resume changes only the sales setting and records audit once",()=>db.rolledBack(async c=>{
 const w=await mkWorld(c),a=await mkAdmin(c);
 await c.query("UPDATE show_sessions SET starts_at=clock_timestamp()+interval '2 days',ends_at=clock_timestamp()+interval '2 days 2 hours' WHERE id=$1",[w.s1.id]);
 expect(await setManualTestSales(exec(c),a.id,w.s1.id,"PAUSED")).toMatchObject({changed:true,salesStatus:"PAUSED"});
 expect(await setManualTestSales(exec(c),a.id,w.s1.id,"PAUSED")).toMatchObject({changed:false});
 expect(await setManualTestSales(exec(c),a.id,w.s1.id,"ON_SALE")).toMatchObject({changed:true,salesStatus:"ON_SALE"});
 expect((await c.query("SELECT count(*)::int AS n FROM admin_audit_logs WHERE target_id=$1 AND action='MANUAL_SALES_CONTROL'",[w.s1.id])).rows[0].n).toBe(2);
}));

it("manual health reports known inconsistent order/hold/history and never mutates state",()=>db.rolledBack(async c=>{
 const w=await mkWorld(c),at=new Date(Date.now()-1260000);
 const o=await mkOrder(c,w.ref(w.u1,w.is1),{payment_mode:"MANUAL_TRANSFER",created_at:at,deposit_due_at:new Date(at.getTime()+600000),hold_expires_at:new Date(at.getTime()+1200000)});
 expect(await readManualHealth(exec(c))).toMatchObject({orderMismatch:1,missingHistory:1,dueUnreported:1,protectedReported:0});
 expect((await c.query("SELECT status FROM orders WHERE id=$1",[o.id])).rows[0].status).toBe("PENDING");
}));

it('allows explicitly eligible reserve seats to be opened with audit, while leaving restricted seats closed',()=>db.rolledBack(async c=>{
 const w=await mkWorld(c),a=await mkAdmin(c); await c.query("UPDATE session_seats SET status='BLOCKED',reserve_release_eligible=true WHERE id=$1",[w.s1a.id]);
 expect((await adminSessionSeats(exec(c),w.s1.id)).seats).toContainEqual(expect.objectContaining({id:w.s1a.id,blockKind:'APPROVED_RESERVE',blockReason:null}));
 expect(await changeSeat(exec(c),w.s1a.id,'SEAT_UNBLOCK',a.id,'approved reserve')).toMatchObject({changed:true,status:'AVAILABLE'});
}));
