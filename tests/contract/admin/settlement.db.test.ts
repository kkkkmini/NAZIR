import { appendSettlementEvent } from "../../../src/server/outbox/settlement-event";
import { projectOrderEvent } from "../../../src/server/outbox/projection";
import { readSettlementSnapshot } from '../../../src/server/outbox/settlement-snapshot';
import { afterAll,beforeAll,describe,expect,inject,it } from 'vitest';
import { cloneTestDb,destroyTestDb,resolveTestServer,type TestDb } from '../schema/helpers/pg';
import { mkWorld,mkAdmin,mkOrder,mkOrderItem,mkPayment,mkTicket,mkHold,confirmOrder,update } from '../schema/helpers/fixtures';
import { createRefundRequest,parseRefundRequest } from '../../../src/server/admin/refund-request';
import { approveRefund,recordPgExecution,type CancelObservation } from '../../../src/server/admin/refund-verification';
import { completeVerifiedRefund,releaseReviewSeats,type SettlementEventSink } from '../../../src/server/admin/settlement';
import type { SqlExecutor,TxRunner } from '../../../src/server/db/sql';
let db:TestDb;
beforeAll(async()=>{db=await cloneTestDb(resolveTestServer(),inject('templateDb'));});
afterAll(async()=>{if(db)await destroyTestDb(db);});
const tx:TxRunner=async fn=>{const c=await db.pool.connect();try{await c.query('BEGIN ISOLATION LEVEL READ COMMITTED');const exec:SqlExecutor=async <T>(sql:string,params:unknown[])=>(await c.query(sql,params)).rows as T[];const value=await fn(exec);await c.query('COMMIT');return value;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}};
/** Test-only event sink. Production must agree on Step 9 event names/projection. */
const event:SettlementEventSink=async (q,e)=>{await q(`INSERT INTO outbox_events(event_type,aggregate_type,aggregate_id,aggregate_version,payload,status) SELECT $2,'ORDER',$1::uuid,coalesce(max(aggregate_version),0)+1,$3::jsonb,'PENDING' FROM outbox_events WHERE aggregate_type='ORDER' AND aggregate_id=$1::uuid RETURNING id`,[e.orderId,e.kind,JSON.stringify(e)]);};
async function world(mode:'paid'|'review'){
  const c=await db.pool.connect();
  try{
    await c.query('BEGIN');
    const w=await mkWorld(c),a=await mkAdmin(c),o=await mkOrder(c,w.ref(w.u1,w.is1));
    const i=await mkOrderItem(c,{orderId:o.id,sessionId:w.s1.id,sessionSeatId:w.s1a.id});
    await c.query('UPDATE purchase_quotas SET counted_seats=1 WHERE identity_subject_id=$1 AND show_session_id=$2',[w.u1.id,w.s1.id]);
    let p,k;
    if(mode==='paid'){
      p=await confirmOrder(c,o,{provider_payment_id:'pk-'+o.id});
      await update(c,'session_seats',w.s1a.id,{status:'SOLD',sold_order_item_id:i.id});
      await mkHold(c,{orderId:o.id,orderItemId:i.id,sessionSeatId:w.s1a.id},{status:'CONVERTED',ended_at:new Date()});
      k=await mkTicket(c,{orderItemId:i.id,sessionSeatId:w.s1a.id});
    }else{
      p=await mkPayment(c,o.id,{status:'SUCCEEDED',role:'EXCESS',approved_amount:100000,provider_payment_id:'pk-'+o.id});
      await mkHold(c,{orderId:o.id,orderItemId:i.id,sessionSeatId:w.s1a.id},{status:'CONFIRMING'});
      await update(c,'orders',o.id,{status:'REVIEW_REQUIRED'});
    }
    await c.query('COMMIT');return {w,a,o,i,p,k};
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
async function refund(f:Awaited<ReturnType<typeof world>>,type:'SEAT'|'PAYMENT_EXCESS'){
  const body=type==='SEAT'?{paymentId:f.p.id,refundType:type,items:[{orderItemId:f.i.id,amount:100000}],reason:'환불'}:{paymentId:f.p.id,refundType:type,amount:100000,reason:'환불'};
  const r=await tx(q=>createRefundRequest(q,f.o.id,parseRefundRequest(body),f.a.id));
  const cancelId='cancel-'+r.id;
  await expect(tx(q=>recordPgExecution(q,r.id,f.a.id,cancelId))).rejects.toMatchObject({code:'INVALID_STATE_TRANSITION'});
  expect(await tx(q=>approveRefund(q,r.id,f.a.id))).toMatchObject({approved:true,changed:true});
  expect(await tx(q=>approveRefund(q,r.id,f.a.id))).toMatchObject({approved:true,changed:false});
  await tx(q=>recordPgExecution(q,r.id,f.a.id,cancelId));
  const observation:CancelObservation={kind:'OBSERVED',provider:'MOCK',paymentKey:f.p.provider_payment_id,merchantRef:f.p.merchant_payment_ref,currency:'KRW',merchantVerified:true,cancels:[{id:cancelId,amount:BigInt(100000),state:'SUCCEEDED'}]};
  return {r,observation};
}
async function state(f:Awaited<ReturnType<typeof world>>){
  const {rows}=await db.query(`SELECT o.status AS "orderStatus",s.status AS "seatStatus",q.counted_seats AS quota,p.refunded_amount::text AS refunded,k.status AS "ticketStatus",h.status AS "holdStatus" FROM orders o JOIN session_seats s ON s.id=$2 JOIN purchase_quotas q ON q.identity_subject_id=o.identity_subject_id AND q.show_session_id=o.show_session_id JOIN payments p ON p.id=$3 JOIN seat_holds h ON h.order_id=o.id LEFT JOIN tickets k ON k.order_item_id=h.order_item_id WHERE o.id=$1`,[f.o.id,f.w.s1a.id,f.p.id]);
  return rows[0];
}
describe('settlement atomicity (real PostgreSQL, mock evidence)',()=>{
  it('settles a full seat refund and replays without a second event',async()=>{
    const f=await world('paid'),{r,observation}=await refund(f,'SEAT');
    expect(await tx(q=>completeVerifiedRefund(q,r.id,f.a.id,observation,'BLOCKED',event))).toMatchObject({changed:true,orderStatus:'REFUNDED',releasedSeats:1});
    expect(await state(f)).toMatchObject({orderStatus:'REFUNDED',seatStatus:'BLOCKED',quota:0,refunded:'100000',ticketStatus:'VOID',holdStatus:'CONVERTED'});
    expect(await tx(q=>completeVerifiedRefund(q,r.id,f.a.id,observation,'BLOCKED',event))).toMatchObject({changed:false});
    expect((await db.query('SELECT id FROM outbox_events WHERE aggregate_id=$1',[f.o.id])).rowCount).toBe(1);
  });
  it('rejects unverified evidence without mutation',async()=>{
    const f=await world('paid'),{r}=await refund(f,'SEAT');
    await expect(tx(q=>completeVerifiedRefund(q,r.id,f.a.id,{kind:'UNAVAILABLE'},'AVAILABLE',event))).rejects.toMatchObject({details:{reason:'REFUND_EVIDENCE_NOT_MATCHED'}});
    expect(await state(f)).toMatchObject({orderStatus:'PAID',seatStatus:'SOLD',quota:1,refunded:'0',ticketStatus:'ISSUED'});
  });
  it('rolls back all writes if event append fails',async()=>{
    const f=await world('paid'),{r,observation}=await refund(f,'SEAT');
    await expect(tx(q=>completeVerifiedRefund(q,r.id,f.a.id,observation,'AVAILABLE',async()=>{throw new Error('event failed');}))).rejects.toThrow('event failed');
    expect(await state(f)).toMatchObject({orderStatus:'PAID',seatStatus:'SOLD',quota:1,refunded:'0',ticketStatus:'ISSUED'});
    expect((await db.query('SELECT status FROM refunds WHERE id=$1',[r.id])).rows[0].status).toBe('VERIFYING');
  });
  it('serializes duplicate settlement on the same refund',async()=>{
    const f=await world('paid'),{r,observation}=await refund(f,'SEAT');
    const both=await Promise.all([1,2].map(()=>tx(q=>completeVerifiedRefund(q,r.id,f.a.id,observation,'AVAILABLE',event))));
    expect(both.filter(x=>x.changed)).toHaveLength(1);expect(await state(f)).toMatchObject({seatStatus:'AVAILABLE',quota:0,refunded:'100000'});
  });
  it('releases review holds, then refunds excess without a second quota decrement',async()=>{
    const f=await world('review');
    expect(await tx(q=>releaseReviewSeats(q,f.o.id,f.a.id,'승인 예외 확인',event))).toMatchObject({status:'UNFULFILLED',changed:true,releasedSeats:1});
    expect(await tx(q=>releaseReviewSeats(q,f.o.id,f.a.id,'승인 예외 확인',event))).toMatchObject({changed:false});
    expect(await state(f)).toMatchObject({orderStatus:'UNFULFILLED',seatStatus:'AVAILABLE',quota:0,holdStatus:'RELEASED',refunded:'0'});
    const {r,observation}=await refund(f,'PAYMENT_EXCESS');
    expect(await tx(q=>completeVerifiedRefund(q,r.id,f.a.id,observation,'BLOCKED',event))).toMatchObject({orderStatus:'REFUNDED',releasedSeats:0});
    expect(await state(f)).toMatchObject({orderStatus:'REFUNDED',seatStatus:'AVAILABLE',quota:0,refunded:'100000'});
  });
  it('rejects unresolved payment without releasing seats',async()=>{
    const f=await world('review');
    await mkPayment(db,f.o.id,{status:'UNKNOWN',provider_payment_id:'unknown-'+f.o.id,unknown_since:new Date()});
    await expect(tx(q=>releaseReviewSeats(q,f.o.id,f.a.id,'확인',event))).rejects.toMatchObject({code:'PAYMENT_IN_PROGRESS'});
    expect(await state(f)).toMatchObject({orderStatus:'REVIEW_REQUIRED',quota:1,holdStatus:'CONFIRMING'});
  });
});

describe('F04 cumulative snapshot of actual settlement ledger',()=>{
  it('captures full primary refund without changing original order values',async()=>{
    const f=await world('paid'),{r,observation}=await refund(f,'SEAT');
    await tx(q=>completeVerifiedRefund(q,r.id,f.a.id,observation,'BLOCKED',event));
    expect(await tx(q=>readSettlementSnapshot(q,f.o.id))).toMatchObject({schemaVersion:2,status:'REFUNDED',originalSeatCount:1,refundedSeatCount:1,validTicketCount:0,primaryApproved:100000,primaryRefunded:100000,primaryRemaining:0,excessApproved:0,excessRefunded:0,latestRefundCompletedAt:expect.any(String)});
  });
  it('distinguishes review release from an excess refund',async()=>{
    const f=await world('review');
    await tx(q=>releaseReviewSeats(q,f.o.id,f.a.id,'승인 예외 확인',event));
    expect(await tx(q=>readSettlementSnapshot(q,f.o.id))).toMatchObject({status:'UNFULFILLED',originalSeatCount:1,refundedSeatCount:0,validTicketCount:0,primaryApproved:0,primaryRefunded:0,excessApproved:100000,excessRefunded:0,latestRefundCompletedAt:null});
    const {r,observation}=await refund(f,'PAYMENT_EXCESS');
    await tx(q=>completeVerifiedRefund(q,r.id,f.a.id,observation,'BLOCKED',event));
    expect(await tx(q=>readSettlementSnapshot(q,f.o.id))).toMatchObject({status:'REFUNDED',refundedSeatCount:0,validTicketCount:0,primaryRefunded:0,excessApproved:100000,excessRefunded:100000,latestRefundCompletedAt:expect.any(String)});
  });
});

describe("F04 durable settlement event",()=>{
  it("appends a cumulative event after real settlement and preserves history on replay",async()=>{
    const f=await world("paid"),{r,observation}=await refund(f,"SEAT");
    await db.query("INSERT INTO outbox_events(event_type,aggregate_type,aggregate_id,aggregate_version,payload,status) VALUES ('ORDER_CREATED','ORDER',$1,1,$2::jsonb,'PENDING')",[f.o.id,JSON.stringify({orderNumber:f.o.order_number,status:"PENDING"})]);
    await tx(q=>completeVerifiedRefund(q,r.id,f.a.id,observation,"BLOCKED",appendSettlementEvent));
    await tx(q=>completeVerifiedRefund(q,r.id,f.a.id,observation,"BLOCKED",appendSettlementEvent));
    const rows=(await db.query<{event_type:string;version:string;payload:unknown}>("SELECT event_type,aggregate_version::text AS version,payload FROM outbox_events WHERE aggregate_id=$1 ORDER BY aggregate_version",[f.o.id])).rows;
    expect(rows.map(x=>x.event_type)).toEqual(["ORDER_CREATED","REFUND_COMPLETED"]);
    expect(projectOrderEvent(rows[1].event_type,BigInt(rows[1].version),rows[1].payload).fields).toMatchObject({status:"REFUNDED",primaryRefunded:100000,validTicketCount:0});
    expect(rows[1].payload).not.toHaveProperty("refundId");
  });
  it("rolls back the entire settlement when predecessor history is missing",async()=>{
    const f=await world("paid"),{r,observation}=await refund(f,"SEAT");
    await expect(tx(q=>completeVerifiedRefund(q,r.id,f.a.id,observation,"BLOCKED",appendSettlementEvent))).rejects.toThrow("SETTLEMENT_EVENT_HISTORY_MISSING");
    expect(await state(f)).toMatchObject({orderStatus:"PAID",seatStatus:"SOLD",quota:1,refunded:"0",ticketStatus:"ISSUED"});
  });
});

it.each(['CLOSED','CANCELED','PAUSED'])('Q-012 never reopens a %s session after refund',async sales_status=>{const f=await world('paid'),{r,observation}=await refund(f,'SEAT');await update(db,'show_sessions',f.w.s1.id,{sales_status});await tx(q=>completeVerifiedRefund(q,r.id,f.a.id,observation,'AVAILABLE',event));expect(await state(f)).toMatchObject({seatStatus:'BLOCKED',ticketStatus:'VOID',quota:0,refunded:'100000'});});

import { verifyAndSettleExcessRefund,verifyAndSettleSeatRefund } from '../../../src/server/admin/excess-settlement';
import { loginAdmin,logoutAdmin } from '../../../src/server/admin/session-store';
import { hashAdminPassword } from '../../../src/server/admin/credentials';
describe('F04/F05 authenticated excess settlement orchestration',()=>{
  async function setup(mode:'paid'|'review'){
    const f=await world(mode),{r,observation}=await refund(f,mode==='paid'?'SEAT':'PAYMENT_EXCESS');
    const password='isolated-test-password';
    await db.query('UPDATE admins SET password_hash=$2 WHERE id=$1',[f.a.id,await hashAdminPassword(password)]);
    const auth=(await loginAdmin({tx,allowPasswordOnly:true,limitLogin:async()=>{}},f.a.email,password,null))!;
    const provider={provider:'MOCK',lookup:async()=>observation};
    return {f,r,auth,provider};
  }
  async function history(f:Awaited<ReturnType<typeof world>>){
    await db.query("INSERT INTO outbox_events(event_type,aggregate_type,aggregate_id,aggregate_version,payload,status) VALUES ('ORDER_CREATED','ORDER',$1,1,$2::jsonb,'PENDING')",[f.o.id,JSON.stringify({orderNumber:f.o.order_number,status:'PENDING'})]);
  }
  it('settles excess and appends one durable event even on replay',async()=>{
    const {f,r,auth,provider}=await setup('review');
    await history(f);
    await tx(q=>releaseReviewSeats(q,f.o.id,f.a.id,'승인 예외 확인',appendSettlementEvent));
    const deps={tx,allowPasswordOnly:true,provider};
    expect(await verifyAndSettleExcessRefund(deps,auth.token,r.id)).toMatchObject({kind:'SETTLED',changed:true,orderStatus:'REFUNDED',releasedSeats:0});
    expect(await verifyAndSettleExcessRefund({...deps,provider:null},auth.token,r.id)).toMatchObject({kind:'SETTLED',changed:false});
    expect(await lookupRefundEvidence({...deps,provider:null},auth.token,r.id)).toEqual({kind:'ALREADY_COMPLETED',id:r.id});
    expect(await state(f)).toMatchObject({orderStatus:'REFUNDED',quota:0,refunded:'100000'});
    expect((await db.query("SELECT id FROM outbox_events WHERE aggregate_id=$1 AND event_type='REFUND_COMPLETED'",[f.o.id])).rowCount).toBe(1);
  });
  it('never settles an ordinary seat refund through excess orchestration',async()=>{
    const {f,r,auth}=await setup('paid');
    expect(await verifyAndSettleExcessRefund({tx,allowPasswordOnly:true,provider:{provider:'MOCK',lookup:async()=>{throw new Error('Must not lookup seat refund');}}},auth.token,r.id)).toEqual({kind:'PENDING',reason:'EXCESS_REFUND_NOT_READY'});
    expect(await state(f)).toMatchObject({seatStatus:'SOLD',refunded:'0',ticketStatus:'ISSUED'});
  });
  it('rejects revoked sessions after provider lookup and preserves the ledger',async()=>{
    const {f,r,auth,provider}=await setup('review');
    expect(await verifyAndSettleExcessRefund({tx,allowPasswordOnly:true,provider:{provider:'MOCK',lookup:async()=>{await logoutAdmin(tx,auth.token);return provider.lookup();}}},auth.token,r.id)).toEqual({kind:'UNAUTHORIZED'});
    expect(await state(f)).toMatchObject({refunded:'0',quota:1});
  });
  it('rolls back excess settlement when durable history is absent',async()=>{
    const {f,r,auth,provider}=await setup('review');
    await expect(verifyAndSettleExcessRefund({tx,allowPasswordOnly:true,provider},auth.token,r.id)).rejects.toThrow('SETTLEMENT_EVENT_HISTORY_MISSING');
    expect(await state(f)).toMatchObject({refunded:'0',quota:1});
  });
});

import {lookupRefundEvidence} from '../../../src/server/admin/refund-lookup';

import {recordSeatRefundIntake,requireSeatRefundIntake,parseSeatRefundIntake} from "../../../src/server/admin/seat-refund-intake";
it("Phase 1 requires actual pre-start intake and manual unused-paper verification before ordinary approval",async()=>{
 const f=await world("paid");
 const r=await tx(q=>createRefundRequest(q,f.o.id,parseRefundRequest({paymentId:f.p.id,refundType:"SEAT",items:[{orderItemId:f.i.id,amount:100000}],reason:"고객 요청"}),f.a.id));
 const {rows:[times]}=await db.query<{now:Date;starts_at:Date}>("SELECT clock_timestamp() AS now,ss.starts_at FROM orders o JOIN show_sessions ss ON ss.id=o.show_session_id WHERE o.id=$1",[f.o.id]);
 const input={receivedAt:new Date(times.now).toISOString(),channel:"EMAIL",physicalStatus:"NOT_COLLECTED_CONFIRMED",customerVerified:true};
 await expect(tx(q=>requireSeatRefundIntake(q,r.id))).rejects.toMatchObject({details:{reason:"INTAKE_REQUIRED"}});
 expect(()=>parseSeatRefundIntake({...input,customerVerified:false})).toThrow();
 await expect(tx(q=>recordSeatRefundIntake(q,r.id,f.a.id,{...input,receivedAt:new Date(times.starts_at).toISOString()}))).rejects.toMatchObject({details:{reason:"RECEIPT_TIME_NOT_ELIGIBLE"}});
 expect(await tx(q=>recordSeatRefundIntake(q,r.id,f.a.id,input))).toMatchObject({changed:true});
 expect(await tx(q=>recordSeatRefundIntake(q,r.id,f.a.id,input))).toMatchObject({changed:false});
 await expect(tx(q=>recordSeatRefundIntake(q,r.id,f.a.id,{...input,channel:"KAKAO_CHANNEL"}))).rejects.toMatchObject({details:{reason:"INTAKE_ALREADY_RECORDED"}});
 await tx(q=>requireSeatRefundIntake(q,r.id));
 expect(await state(f)).toMatchObject({orderStatus:"PAID",seatStatus:"SOLD",ticketStatus:"ISSUED",refunded:"0",quota:1});
 expect((await db.query("SELECT action,after_data FROM admin_audit_logs WHERE target_id=$1 AND action='SEAT_REFUND_INTAKE'",[r.id])).rows).toEqual([{action:"SEAT_REFUND_INTAKE",after_data:{...input,ticketIds:[f.k!.id]}}]);
});

it("ordinary authenticated refund settlement requires recorded intake under settlement locks",async()=>{
 const f=await world("paid");
 const body={paymentId:f.p.id,refundType:"SEAT",items:[{orderItemId:f.i.id,amount:100000}],reason:"고객 요청"};
 const r=await tx(q=>createRefundRequest(q,f.o.id,parseRefundRequest(body),f.a.id));
 const {rows:[times]}=await db.query<{now:Date}>("SELECT clock_timestamp() AS now");
 const input={receivedAt:times.now.toISOString(),channel:"EMAIL",physicalStatus:"RECOVERED_AND_INVALIDATED",customerVerified:true};
 await tx(q=>recordSeatRefundIntake(q,r.id,f.a.id,input));
 await tx(q=>approveRefund(q,r.id,f.a.id));
 const cancelId="cancel-"+r.id;
 await tx(q=>recordPgExecution(q,r.id,f.a.id,cancelId));
 await db.query("INSERT INTO outbox_events(event_type,aggregate_type,aggregate_id,aggregate_version,payload,status) VALUES ('ORDER_CREATED','ORDER',$1,1,$2::jsonb,'PENDING')",[f.o.id,JSON.stringify({orderNumber:f.o.order_number,status:"PENDING"})]);
 const obs:CancelObservation={kind:"OBSERVED",provider:"MOCK",paymentKey:f.p.provider_payment_id,merchantRef:f.p.merchant_payment_ref,currency:"KRW",merchantVerified:true,cancels:[{id:cancelId,amount:BigInt(100000),state:"SUCCEEDED"}]};
 const expected={paymentId:f.p.id,cancelId,totalAmount:"100000",executedBy:f.a.id,refundType:"SEAT" as const};
 const password="isolated-seat-refund-test",key=randomBytes(32),secret=randomBytes(20);
 await db.query("UPDATE admins SET password_hash=$2,mfa_secret_encrypted=$3 WHERE id=$1",[f.a.id,await hashAdminPassword(password),encryptMfaSecret(key,f.a.id,secret)]);
 const [{ms}]=(await db.query<{ms:string}>("SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS ms")).rows;
 const auth=(await loginAdmin({tx,allowPasswordOnly:true,limitLogin:async()=>{},mfaKey:key},f.a.email,password,null,totpAtCounter(secret,Math.floor(Number(ms)/30000))))!;
 const provider={provider:"MOCK",lookup:async()=>obs};
 expect(await verifyAndSettleSeatRefund({tx,allowPasswordOnly:true,provider},auth.token,r.id)).toMatchObject({kind:"SETTLED",changed:true,orderStatus:"REFUNDED",releasedSeats:1});
 expect(await tx(q=>completeVerifiedRefund(q,r.id,f.a.id,obs,"BLOCKED",appendSettlementEvent,expected))).toMatchObject({changed:false});
 expect(await state(f)).toMatchObject({seatStatus:"BLOCKED",ticketStatus:"VOID",quota:0,refunded:"100000"});
 expect((await db.query("SELECT id FROM outbox_events WHERE aggregate_id=$1 AND event_type='REFUND_COMPLETED'",[f.o.id])).rowCount).toBe(1);
});
import {randomBytes} from "node:crypto";
import {encryptMfaSecret} from "../../../src/server/admin/mfa-secret";
import {totpAtCounter} from "../../../src/server/admin/totp";
