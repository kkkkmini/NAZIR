import {afterAll,beforeAll,expect,inject,it} from "vitest";
import {cloneTestDb,destroyTestDb,resolveTestServer,type TestDb} from "./helpers/pg";
import {mkWorld,mkOrder,mkOrderItem,mkHold,expectDbError,mkPayment,mkAdmin,checkAtCommit} from "./helpers/fixtures";
import {expireManualTransferInTx,rejectUnfundedReportInTx} from "../../../src/server/booking/order-lifecycle";
import {reportTransferInTx} from "../../../src/server/booking/manual-transfer-report";
import {recordBankReceiptInTx,approveBankReceiptInTx,confirmBankReceiptInTx} from "../../../src/server/booking/manual-transfer-settlement";
import type {SqlExecutor} from "../../../src/server/db/sql";
import type {PoolClient} from "pg";
let db:TestDb;
beforeAll(async()=>{db=await cloneTestDb(resolveTestServer(),inject("templateDb"));});
afterAll(async()=>{if(db)await destroyTestDb(db);});
const exec=(c:PoolClient):SqlExecutor=>async<T>(sql:string,params:unknown[]) =>(await c.query(sql,params)).rows as T[];
async function fixture(c:PoolClient,elapsed:number){
 const w=await mkWorld(c);const at=new Date(Date.now()-elapsed);
 const o=await mkOrder(c,w.ref(w.u1,w.is1),{payment_mode:"MANUAL_TRANSFER",total_amount:40000,created_at:at,deposit_due_at:new Date(at.getTime()+600000),hold_expires_at:new Date(at.getTime()+1200000)});
 const i=await mkOrderItem(c,{orderId:o.id,sessionId:w.s1.id,sessionSeatId:w.s1a.id},{price:40000});
 await mkHold(c,{orderId:o.id,orderItemId:i.id,sessionSeatId:w.s1a.id});
 return {w,o};
}
it("accepts a report in grace, protects seats and does not create payment or ticket",()=>db.rolledBack(async c=>{
 const {w,o}=await fixture(c,660000);
 const first=await reportTransferInTx(exec(c),o.id,w.u1.id);
 expect(first.changed).toBe(true);
 expect(await reportTransferInTx(exec(c),o.id,w.u1.id)).toEqual({...first,changed:false});
 const {rows:[r]}=await c.query("SELECT o.status,o.deposit_reported_at,h.status AS hold,(SELECT count(*)::int FROM payments WHERE order_id=o.id) AS payments,(SELECT count(*)::int FROM tickets t JOIN order_items i ON i.id=t.order_item_id WHERE i.order_id=o.id) AS tickets FROM orders o JOIN seat_holds h ON h.order_id=o.id WHERE o.id=$1",[o.id]);
 expect(r).toMatchObject({status:"PENDING",hold:"CONFIRMING",payments:0,tickets:0});
 await expectDbError(c,"UPDATE orders SET deposit_reported_at=NULL WHERE id=$1",[o.id],{code:"23001"});
}));
it("rejects late reports, other accounts, timer extension and PG payment creation",()=>db.rolledBack(async c=>{
 const {w,o}=await fixture(c,1260000);
 await expect(reportTransferInTx(exec(c),o.id,w.u2.id)).rejects.toMatchObject({code:"NOT_FOUND"});
 await expect(reportTransferInTx(exec(c),o.id,w.u1.id)).rejects.toMatchObject({code:"HOLD_EXPIRED"});
 await expectDbError(c,"UPDATE orders SET hold_expires_at=hold_expires_at+interval '1 second' WHERE id=$1",[o.id],{code:"23001"});
 await c.query("SAVEPOINT pg_guard");
 await expect(mkPayment(c,o.id,{requested_amount:40000})).rejects.toMatchObject({code:"23514"});
 await c.query("ROLLBACK TO SAVEPOINT pg_guard");await c.query("RELEASE SAVEPOINT pg_guard");
}));

it("allocates verified bank evidence once, issues real ticket and keeps PG fields empty",()=>db.rolledBack(async c=>{
 const {w,o}=await fixture(c,660000);const admin=await mkAdmin(c);
 const at=new Date(Date.now()-120000).toISOString();
 const {rows:[order]}=await c.query("SELECT total_amount FROM orders WHERE id=$1",[o.id]);
 // fixture order price must equal its item total for settlement
 const {rows:[item]}=await c.query("SELECT price FROM order_items WHERE order_id=$1",[o.id]);
 expect(BigInt(order.total_amount)).toBe(BigInt(item.price));
 const observed={accountAlias:"test-account",transactionReference:"unique-bank-reference",amountWon:Number(order.total_amount),receivedAt:at};
 const r=await recordBankReceiptInTx(exec(c),admin.id,observed);
 expect(await recordBankReceiptInTx(exec(c),admin.id,observed)).toEqual({receiptId:r.receiptId,changed:false});
 await expect(recordBankReceiptInTx(exec(c),admin.id,{...observed,amountWon:observed.amountWon+1})).rejects.toMatchObject({code:"INVALID_STATE_TRANSITION"});
 const sale=await approveBankReceiptInTx(exec(c),admin.id,o.id,r.receiptId,"test-account");
 expect(sale).toMatchObject({kind:"sold",orderId:o.id,tickets:[expect.objectContaining({ticketNumber:expect.stringMatching(/^NZR-/)})]});
 await checkAtCommit(c);
 const again=await approveBankReceiptInTx(exec(c),admin.id,o.id,r.receiptId,"test-account");
 expect(again).toMatchObject({kind:"already_applied",orderId:o.id});
 const {rows:[p]}=await c.query("SELECT provider,status,method_type,bank_receipt_id,pg_transaction_id,provider_payment_id,return_nonce_hash FROM payments WHERE order_id=$1",[o.id]);
 expect(p).toMatchObject({provider:"MANUAL_TRANSFER",status:"SUCCEEDED",method_type:"BANK_TRANSFER",bank_receipt_id:r.receiptId,pg_transaction_id:null,provider_payment_id:null,return_nonce_hash:null});
 expect((await c.query("SELECT status FROM session_seats WHERE id=$1",[w.s1a.id])).rows[0].status).toBe("SOLD");
 const second=await fixture(c,660000);
 expect(await approveBankReceiptInTx(exec(c),admin.id,second.o.id,r.receiptId,"test-account")).toMatchObject({kind:"exception",reason:"RECEIPT_ALLOCATED"});
}));

it("rejects wrong account, late payment and expired unreported orders without issuing a ticket",()=>db.rolledBack(async c=>{
 const {o}=await fixture(c,660000);const admin=await mkAdmin(c);
 const r=await recordBankReceiptInTx(exec(c),admin.id,{accountAlias:"test-account",transactionReference:"late-bank-reference",amountWon:40000,receivedAt:new Date(Date.now()-1000).toISOString()});
 expect(await approveBankReceiptInTx(exec(c),admin.id,o.id,r.receiptId,"other-account")).toMatchObject({kind:"exception",reason:"ACCOUNT_MISMATCH"});
 expect(await approveBankReceiptInTx(exec(c),admin.id,o.id,r.receiptId,"test-account")).toMatchObject({kind:"exception",reason:"LATE"});
 const expired=await fixture(c,1260000);
 const timely=await recordBankReceiptInTx(exec(c),admin.id,{accountAlias:"test-account",transactionReference:"unreported-bank-reference",amountWon:40000,receivedAt:new Date(Date.now()-1000000).toISOString()});
 expect(await approveBankReceiptInTx(exec(c),admin.id,expired.o.id,timely.receiptId,"test-account")).toMatchObject({kind:"exception",reason:"SEATS_RELEASED"});
 expect((await c.query("SELECT count(*)::int AS n FROM payments WHERE order_id=ANY($1::uuid[])",[[o.id,expired.o.id]])).rows[0].n).toBe(0);
}));

it("operator expiry releases only due unreported manual orders and is idempotent",()=>db.rolledBack(async c=>{
 const admin=await mkAdmin(c);
 const due=await fixture(c,1260000);
 await c.query("UPDATE purchase_quotas SET counted_seats=1 WHERE identity_subject_id=$1 AND show_session_id=$2",[due.w.u1.id,due.w.s1.id]);
 const fresh=await fixture(c,660000);
 expect(await expireManualTransferInTx(exec(c),fresh.o.id,admin.id)).toMatchObject({kind:"not_due"});
 const reported=await fixture(c,1260000);
 await c.query("UPDATE orders SET deposit_reported_at=created_at+interval '11 minutes' WHERE id=$1",[reported.o.id]);
 await c.query("UPDATE seat_holds SET status='CONFIRMING' WHERE order_id=$1",[reported.o.id]);
 expect(await expireManualTransferInTx(exec(c),reported.o.id,admin.id)).toMatchObject({kind:"not_due"});
 expect(await expireManualTransferInTx(exec(c),due.o.id,admin.id)).toMatchObject({kind:"expired",seats:1});
 expect(await expireManualTransferInTx(exec(c),due.o.id,admin.id)).toMatchObject({kind:"not_pending",status:"EXPIRED"});
 const {rows:[state]}=await c.query("SELECT o.status,h.status AS hold,q.counted_seats FROM orders o JOIN seat_holds h ON h.order_id=o.id JOIN purchase_quotas q ON q.identity_subject_id=o.identity_subject_id AND q.show_session_id=o.show_session_id WHERE o.id=$1",[due.o.id]);
 expect(state).toMatchObject({status:"EXPIRED",hold:"EXPIRED",counted_seats:0});
 expect((await c.query("SELECT status FROM seat_holds WHERE order_id=$1",[reported.o.id])).rows[0].status).toBe("CONFIRMING");
 const pg=await mkOrder(c,fresh.w.ref(fresh.w.u2,fresh.w.is2),{hold_expires_at:new Date(Date.now()-1000)});
 expect(await expireManualTransferInTx(exec(c),pg.id,admin.id)).toMatchObject({kind:"not_found"});
}));

it("reported orders are released only by explicit due bank recheck, preserving the report and audit",()=>db.rolledBack(async c=>{
 const admin=await mkAdmin(c);
 const setup=async(elapsed:number)=>{const f=await fixture(c,elapsed);await c.query("UPDATE orders SET deposit_reported_at=created_at+interval '1 minute' WHERE id=$1",[f.o.id]);await c.query("UPDATE seat_holds SET status='CONFIRMING' WHERE order_id=$1",[f.o.id]);await c.query("UPDATE purchase_quotas SET counted_seats=1 WHERE identity_subject_id=$1 AND show_session_id=$2",[f.w.u1.id,f.w.s1.id]);return f;};
 const fresh=await setup(660000);
 await expect(rejectUnfundedReportInTx(exec(c),fresh.o.id,admin.id)).rejects.toMatchObject({code:"INVALID_STATE_TRANSITION"});
 const due=await setup(1260000);
 expect(await expireManualTransferInTx(exec(c),due.o.id,admin.id)).toMatchObject({kind:"not_due"});
 expect(await rejectUnfundedReportInTx(exec(c),due.o.id,admin.id)).toEqual({status:"CANCELED",releasedSeats:1,changed:true});
 expect(await rejectUnfundedReportInTx(exec(c),due.o.id,admin.id)).toEqual({status:"CANCELED",releasedSeats:0,changed:false});
 const {rows:[state]}=await c.query("SELECT o.status,o.deposit_reported_at IS NOT NULL AS reported,h.status AS hold,q.counted_seats FROM orders o JOIN seat_holds h ON h.order_id=o.id JOIN purchase_quotas q ON q.identity_subject_id=o.identity_subject_id AND q.show_session_id=o.show_session_id WHERE o.id=$1",[due.o.id]);
 expect(state).toMatchObject({status:"CANCELED",reported:true,hold:"RELEASED",counted_seats:0});
 await c.query("INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,after_data) VALUES($1,'BANK_RECEIPT_REVIEW_REQUIRED','ORDER',$2,'{}')",[admin.id,fresh.o.id]);
 await expect(rejectUnfundedReportInTx(exec(c),fresh.o.id,admin.id)).rejects.toMatchObject({code:"INVALID_STATE_TRANSITION"});
}));

it("reported mismatch closes only with explicitly checked unallocated receipt, and never issues a ticket",()=>db.rolledBack(async c=>{
 const admin=await mkAdmin(c),{w,o}=await fixture(c,1260000);
 await c.query("UPDATE orders SET deposit_reported_at=created_at+interval '1 minute' WHERE id=$1",[o.id]);
 await c.query("UPDATE seat_holds SET status='CONFIRMING' WHERE order_id=$1",[o.id]);
 await c.query("UPDATE purchase_quotas SET counted_seats=1 WHERE identity_subject_id=$1 AND show_session_id=$2",[w.u1.id,w.s1.id]);
 const observation={accountAlias:"test-account",transactionReference:"partial-historical",amountWon:30000,receivedAt:new Date(Date.now()-1000000).toISOString()};
 expect(await confirmBankReceiptInTx(exec(c),admin.id,o.id,observation)).toMatchObject({kind:"exception",reason:"UNDERPAID"});
 await expect(rejectUnfundedReportInTx(exec(c),o.id,admin.id)).rejects.toMatchObject({code:"INVALID_STATE_TRANSITION"});
 await expect(rejectUnfundedReportInTx(exec(c),o.id,admin.id,"other-account")).rejects.toMatchObject({code:"INVALID_STATE_TRANSITION"});
 expect(await rejectUnfundedReportInTx(exec(c),o.id,admin.id,"test-account")).toEqual({status:"CANCELED",releasedSeats:1,changed:true});
 expect(await rejectUnfundedReportInTx(exec(c),o.id,admin.id,"test-account")).toEqual({status:"CANCELED",releasedSeats:0,changed:false});
 expect((await c.query("SELECT count(*)::int AS n FROM payments WHERE order_id=$1",[o.id])).rows[0].n).toBe(0);
}));
