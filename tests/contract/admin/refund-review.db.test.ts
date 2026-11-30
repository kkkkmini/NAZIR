import { afterAll,beforeAll,describe,expect,inject,it } from 'vitest';
import { cloneTestDb,destroyTestDb,resolveTestServer,type TestDb } from '../schema/helpers/pg';
import { mkWorld,mkAdmin,mkOrder,mkOrderItem,mkPayment,mkTicket,confirmOrder,insert,update } from '../schema/helpers/fixtures';
import { createRefundRequest,parseRefundRequest,withdrawRefund } from '../../../src/server/admin/refund-request';
import { acknowledgeReview } from '../../../src/server/admin/review-actions';
import type { SqlExecutor } from '../../../src/server/db/sql';
import type { PoolClient } from 'pg';
let db:TestDb;
beforeAll(async()=>{db=await cloneTestDb(resolveTestServer(),inject('templateDb'));});
afterAll(async()=>{if(db)await destroyTestDb(db);});
const exec=(c:PoolClient):SqlExecutor=>async <T>(sql:string,params:unknown[]) => (await c.query(sql,params)).rows as T[];
const excess=(paymentId:string,amount:number)=>parseRefundRequest({paymentId,refundType:'PAYMENT_EXCESS',amount,reason:'중복 승인'});
describe('admin refund requests and review actions',()=>{
  it('records EXCESS refund, reserves amount, withdraws without touching payment or seat',()=>db.rolledBack(async c=>{
    const w=await mkWorld(c),a=await mkAdmin(c),o=await mkOrder(c,w.ref(w.u1,w.is1));
    const p=await mkPayment(c,o.id,{status:'SUCCEEDED',role:'EXCESS',approved_amount:100000});
    const r=await createRefundRequest(exec(c),o.id,excess(p.id,60000),a.id);
    expect(r).toMatchObject({status:'REQUESTED',totalAmount:'60000'});
    await expect(createRefundRequest(exec(c),o.id,excess(p.id,40001),a.id)).rejects.toMatchObject({reason:'AMOUNT_EXCEEDS_AVAILABLE'});
    expect((await c.query('SELECT refunded_amount FROM payments WHERE id=$1',[p.id])).rows[0].refunded_amount).toBe('0');
    expect((await c.query('SELECT status FROM session_seats WHERE id=$1',[w.s1a.id])).rows[0].status).toBe('AVAILABLE');
    expect((await withdrawRefund(exec(c),r.id,a.id,'요청 철회')).changed).toBe(true);
    expect((await withdrawRefund(exec(c),r.id,a.id,'요청 철회')).changed).toBe(false);
    expect((await createRefundRequest(exec(c),o.id,excess(p.id,100000),a.id)).status).toBe('REQUESTED');
  }));
  it('records a SEAT refund at full price and leaves issued ticket and sold seat unchanged',()=>db.rolledBack(async c=>{
    const w=await mkWorld(c),a=await mkAdmin(c),o=await mkOrder(c,w.ref(w.u1,w.is1));
    const i=await mkOrderItem(c,{orderId:o.id,sessionId:w.s1.id,sessionSeatId:w.s1a.id});
    const p=await confirmOrder(c,o);
    await update(c,'session_seats',w.s1a.id,{status:'SOLD',sold_order_item_id:i.id});
    const k=await mkTicket(c,{orderItemId:i.id,sessionSeatId:w.s1a.id});
    const request=(amount:number)=>parseRefundRequest({paymentId:p.id,refundType:'SEAT',items:[{orderItemId:i.id,amount}],reason:'고객 요청'});
    await expect(createRefundRequest(exec(c),o.id,request(99999),a.id)).rejects.toMatchObject({reason:'SEAT_AMOUNT_MUST_EQUAL_PRICE'});
    const r=await createRefundRequest(exec(c),o.id,request(100000),a.id);
    expect((await c.query('SELECT amount FROM refund_items WHERE refund_id=$1',[r.id])).rows[0].amount).toBe('100000');
    expect((await c.query('SELECT status FROM tickets WHERE id=$1',[k.id])).rows[0].status).toBe('ISSUED');
    expect((await c.query('SELECT status FROM session_seats WHERE id=$1',[w.s1a.id])).rows[0].status).toBe('SOLD');
    expect((await c.query('SELECT status FROM orders WHERE id=$1',[o.id])).rows[0].status).toBe('PAID');
  }));
  it('never withdraws VERIFYING refund',()=>db.rolledBack(async c=>{
    const w=await mkWorld(c),a=await mkAdmin(c),o=await mkOrder(c,w.ref(w.u1,w.is1));const p=await mkPayment(c,o.id,{status:'SUCCEEDED',role:'EXCESS',approved_amount:100000});
    const r=await createRefundRequest(exec(c),o.id,excess(p.id,100000),a.id);
    await update(c,'refunds',r.id,{status:'VERIFYING',pg_executed_by_admin_id:a.id});
    await expect(withdrawRefund(exec(c),r.id,a.id,'철회')).rejects.toMatchObject({code:'INVALID_STATE_TRANSITION'});
  }));
  it('acknowledges INFO once, rejects CRITICAL without state changes',()=>db.rolledBack(async c=>{
    const a=await mkAdmin(c);const info=await insert(c,'review_cases',{case_type:'WEBHOOK_FAILED',severity:'INFO',status:'OPEN',dedupe_key:`test-info:${a.id}`});
    const critical=await insert(c,'review_cases',{case_type:'WEBHOOK_FAILED',severity:'CRITICAL',status:'OPEN',dedupe_key:`test-critical:${a.id}`});
    expect((await acknowledgeReview(exec(c),info.id,a.id,'확인 완료')).changed).toBe(true);
    expect((await acknowledgeReview(exec(c),info.id,a.id,'확인 완료')).changed).toBe(false);
    await expect(acknowledgeReview(exec(c),critical.id,a.id,'확인 완료')).rejects.toMatchObject({code:'INVALID_STATE_TRANSITION'});
    expect((await c.query('SELECT id FROM admin_audit_logs WHERE target_id=$1',[info.id])).rowCount).toBe(1);
    expect((await c.query('SELECT status FROM review_cases WHERE id=$1',[critical.id])).rows[0].status).toBe('OPEN');
  }));
  it('serializes concurrent EXCESS requests on the same payment',async()=>{
    const w=await mkWorld(db),a=await mkAdmin(db),o=await mkOrder(db,w.ref(w.u1,w.is1));const p=await mkPayment(db,o.id,{status:'SUCCEEDED',role:'EXCESS',approved_amount:100000});
    const first=await db.pool.connect(),second=await db.pool.connect();
    try{
      await first.query('BEGIN');await second.query('BEGIN');
      await createRefundRequest(exec(first),o.id,excess(p.id,70000),a.id);
      const competing=createRefundRequest(exec(second),o.id,excess(p.id,70000),a.id).then(()=>null,e=>e);
      await first.query('COMMIT');expect(await competing).toMatchObject({reason:'AMOUNT_EXCEEDS_AVAILABLE'});await second.query('ROLLBACK');
      expect((await db.query('SELECT id FROM refunds WHERE payment_id=$1',[p.id])).rowCount).toBe(1);
    }finally{await first.query('ROLLBACK');await second.query('ROLLBACK');first.release();second.release();}
  });
});
