import {randomUUID} from "node:crypto";
import {beforeAll,afterAll,it,expect,inject} from "vitest";
import {PrismaPg} from "@prisma/adapter-pg";
import {PrismaClient} from "../../../src/generated/prisma/client";
import {cloneTestDb,destroyTestDb,resolveTestServer,type TestDb} from "./helpers/pg";
import {bookingFixtures} from "./helpers/booking";
import {mkSubject,mkAdmin} from "./helpers/fixtures";
import {createOrder,parseCreateOrderBody} from "../../../src/server/booking/create-order";
import {idempotencyKeyHash} from "../../../src/server/booking/idempotency";
import {sha256Hex} from "../../../src/server/lib/crypto/hmac";
import {reportTransfer} from "../../../src/server/booking/manual-transfer-report";
import {confirmBankReceipt} from "../../../src/server/booking/manual-transfer-settlement";
let db:TestDb;let prisma:PrismaClient;let fx:ReturnType<typeof bookingFixtures>;
beforeAll(async()=>{db=await cloneTestDb(resolveTestServer(),inject("templateDb"));prisma=new PrismaClient({adapter:new PrismaPg({connectionString:db.url})});fx=bookingFixtures(db,()=>prisma);});
afterAll(async()=>{await prisma?.$disconnect();if(db)await destroyTestDb(db);});
it("creates one real manual order with immutable 10/20 window, report, bank approval and issued ticket",async()=>{
 const w=await fx.world({prices:[40000]});
 const subject=await mkSubject(db,{subject_key_type:"KAKAO"});const p=await fx.person({subjectId:subject.id,provider:"KAKAO"});
 const deps={...fx.orderDeps(),allowManualTransfer:true};
 const input={sessionTokenHash:sha256Hex(p.token),bindingHash:sha256Hex(p.binding),idempotencyKeyHash:idempotencyKeyHash(randomUUID()),request:parseCreateOrderBody({sessionId:w.sessionId,sessionSeatIds:w.seats}),transferContact:{customerName:"테스트 예매자",customerPhone:"010-1234-5678",depositSenderName:"테스트 입금자"}};
 const a=await createOrder(deps,input);expect(a.body.paymentMode).toBe("MANUAL_TRANSFER");expect(a.access).toBeNull();
 expect(Date.parse(a.body.holdExpiresAt)-Date.parse(a.body.depositDueAt!)).toBe(600000);
 expect((await createOrder(deps,input)).body).toEqual(a.body);
 const [row]=await fx.q("SELECT deposit_sender_name,customer_name,customer_phone,extract(epoch FROM deposit_due_at-created_at)::int AS first,extract(epoch FROM hold_expires_at-created_at)::int AS second FROM orders WHERE id=$1",[a.body.orderId]);
 expect(row).toMatchObject({first:600,second:1200});expect(row.deposit_sender_name).not.toContain("테스트");
 expect((await reportTransfer(fx.txDeps(),a.body.orderId,{tokenHash:input.sessionTokenHash,bindingHash:input.bindingHash})).changed).toBe(true);
 const admin=await mkAdmin(db);
 const evidence={accountAlias:"test",transactionReference:randomUUID(),amountWon:40000,receivedAt:new Date().toISOString()};
 expect(await confirmBankReceipt(fx.txDeps(),admin.id,a.body.orderId,evidence)).toMatchObject({kind:"sold",tickets:[expect.objectContaining({ticketNumber:expect.stringMatching(/^NZR-/)})]});
 expect(await confirmBankReceipt(fx.txDeps(),admin.id,a.body.orderId,evidence)).toMatchObject({kind:"already_applied"});
 const [counts]=await fx.q("SELECT count(*)::int AS n FROM payments WHERE order_id=$1",[a.body.orderId]);expect(counts.n).toBe(1);
 expect((await fx.state(a.body.orderId)).status).toBe("PAID");
});
it("refuses manual create through legacy identity and when server opt-in is absent",async()=>{
 const w=await fx.world();const p=await fx.person();const input={sessionTokenHash:sha256Hex(p.token),bindingHash:sha256Hex(p.binding),idempotencyKeyHash:idempotencyKeyHash(randomUUID()),request:parseCreateOrderBody({sessionId:w.sessionId,sessionSeatIds:[w.seats[0]]}),transferContact:{customerName:"테스트",customerPhone:"01012345678",depositSenderName:"테스트"}};
 await expect(createOrder(fx.orderDeps(),input)).rejects.toMatchObject({code:"INVALID_STATE_TRANSITION"});
 await expect(createOrder({...fx.orderDeps(),allowManualTransfer:true},input)).rejects.toMatchObject({code:"IDENTITY_VERIFICATION_FAILED"});
});

it("records mismatched observed receipts without sale or duplicated review records",async()=>{
 const w=await fx.world({prices:[40000]});const subject=await mkSubject(db,{subject_key_type:"KAKAO"});const p=await fx.person({subjectId:subject.id,provider:"KAKAO"});
 const a=await createOrder({...fx.orderDeps(),allowManualTransfer:true},{sessionTokenHash:sha256Hex(p.token),bindingHash:sha256Hex(p.binding),idempotencyKeyHash:idempotencyKeyHash(randomUUID()),request:parseCreateOrderBody({sessionId:w.sessionId,sessionSeatIds:w.seats}),transferContact:{customerName:"테스트",customerPhone:"01012345678",depositSenderName:"테스트"}});
 const admin=await mkAdmin(db),evidence={accountAlias:"test",transactionReference:randomUUID(),amountWon:30000,receivedAt:new Date().toISOString()};
 const result=await confirmBankReceipt(fx.txDeps(),admin.id,a.body.orderId,evidence);expect(result).toMatchObject({kind:"exception",reason:"UNDERPAID"});
 expect(await confirmBankReceipt(fx.txDeps(),admin.id,a.body.orderId,evidence)).toEqual(result);
 expect((await fx.state(a.body.orderId)).status).toBe("PENDING");
 const [counts]=await fx.q("SELECT (SELECT count(*)::int FROM payments WHERE order_id=$1) AS payments,(SELECT count(*)::int FROM admin_audit_logs WHERE target_id=$1 AND action='BANK_RECEIPT_REVIEW_REQUIRED') AS reviews",[a.body.orderId]);expect(counts).toMatchObject({payments:0,reviews:1});
});
