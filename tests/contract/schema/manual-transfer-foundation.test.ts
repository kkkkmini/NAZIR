import {afterAll,beforeAll,expect,inject,it} from "vitest";
import {cloneTestDb,destroyTestDb,resolveTestServer,type TestDb} from "./helpers/pg";
import {mkWorld,mkOrder,mkOrderItem,mkHold,expectDbError,mkPayment,mkAdmin,checkAtCommit} from "./helpers/fixtures";
import {reportTransferInTx} from "../../../src/server/booking/manual-transfer-report";
import {recordBankReceiptInTx,approveBankReceiptInTx} from "../../../src/server/booking/manual-transfer-settlement";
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
