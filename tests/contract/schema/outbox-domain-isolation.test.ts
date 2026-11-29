/** OUT-01/02/03: real Step 5/6 producer -> failing mirror -> recovery, without modifying the domain. */
import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, expect, inject, it } from "vitest";
import { PrismaClient } from "../../../src/generated/prisma/client";
import { loadDbPoolConfig } from "../../../src/server/config/db-pool-config";
import { buildPgPoolConfig } from "../../../src/server/db/pg-adapter";
import type { SqlExecutor } from "../../../src/server/db/sql";
import { MockMirrorAdapter, type MirrorAdapter } from "../../../src/server/outbox/adapter";
import { RecoverableOutboxRepository } from "../../../src/server/outbox/failure-repository";
import { runOutboxBatch } from "../../../src/server/outbox/worker";
import { enterConfirm } from "../../../src/server/payments/tx1";
import { confirmSale } from "../../../src/server/payments/tx2-sale";
import { bookingFixtures } from "./helpers/booking";
import { mkPayment } from "./helpers/fixtures";
import { cloneTestDb, destroyTestDb, resolveTestServer, type TestDb } from "./helpers/pg";

let db: TestDb;
let prisma: PrismaClient;
let fx: ReturnType<typeof bookingFixtures>;
let repo: RecoverableOutboxRepository;
const policy = {leaseMs:60000,maxAttempts:3,baseDelayMs:60000,maxDelayMs:120000};
beforeAll(async () => {
  db = await cloneTestDb(resolveTestServer(), inject("templateDb"));
  prisma = new PrismaClient({adapter:new PrismaPg(buildPgPoolConfig(db.url,"DATABASE_URL",{...loadDbPoolConfig({},"test"),poolMax:20}))});
  fx = bookingFixtures(db, () => prisma);
  const sql: SqlExecutor = async <T>(q: string, params: unknown[]) => (await db.query(q,params)).rows as T[];
  repo = new RecoverableOutboxRepository(sql);
});
afterAll(async () => {
  await prisma.$disconnect();
  await destroyTestDb(db);
});
it("a real PAID order, payment, seats and tickets are unchanged by mirror failure and recover in event order", async () => {
  const w = await fx.world({prices:[40000]});
  const r = await fx.createFor(await fx.person(),w,w.seats);
  const orderId = r.body.orderId;
  const orderNumber = r.body.orderNumber;
  const total = BigInt(r.body.totalAmount);
  const payment = await mkPayment(db,orderId,{requested_amount:total,method_type:"CARD"});
  const ref = payment.merchant_payment_ref as string;
  const key = "pk_"+randomUUID().replace(/-/g,"");
  expect((await enterConfirm(fx.txDeps(),{provider:"MOCK",merchantPaymentRef:ref,providerPaymentId:key,amount:total})).kind).toBe("confirming");
  const sale = await confirmSale(fx.txDeps(),{provider:"MOCK",source:"RETURN",approved:{
    providerPaymentId:key,merchantPaymentRef:ref,merchantId:"test_mid_outbox",
    approvedAmount:total,currency:"KRW",approvedAt:new Date("2026-11-29T00:00:00.000Z"),
    pgTransactionId:"txn_"+randomUUID().replace(/-/g,""),methodType:"CARD",methodRaw:"카드",
    cardCompany:"SHINHAN",easyPayProvider:null,unmapped:[],
  }},{allowList:{card:true,cardCompanies:["SHINHAN"],easyPayProviders:["TOSSPAY"]},expectedMerchantIds:["test_mid_outbox"]});
  expect(sale.kind).toBe("sold");
  const domain = async () => ({
    order:await fx.state(orderId),
    payment:await fx.q("SELECT status, role, approved_amount, updated_at FROM payments WHERE id=$1",[payment.id]),
    seats:await fx.q("SELECT id,status,sold_order_item_id FROM session_seats WHERE id=ANY($1::uuid[]) ORDER BY id",[w.seats]),
    tickets:await fx.q("SELECT t.id,t.status,t.ticket_number FROM tickets t JOIN order_items i ON i.id=t.order_item_id WHERE i.order_id=$1 ORDER BY t.id",[orderId]),
  });
  const before = await domain();
  expect(before.order).toMatchObject({status:"PAID",holds:["CONVERTED"],outbox:["ORDER_CREATED:1","ORDER_PAID:2"]});
  expect(before.payment[0]).toMatchObject({status:"SUCCEEDED",role:"PRIMARY"});
  expect(before.tickets).toHaveLength(1);
  expect(before.seats[0].status).toBe("SOLD");
  const broken: MirrorAdapter = {async apply(){throw new Error("external outage");}};
  expect(await runOutboxBatch(repo,broken,policy,10)).toMatchObject({claimed:1,retry:1});
  expect(await domain()).toEqual(before);
  expect(await fx.q("SELECT status FROM outbox_events WHERE aggregate_id=$1 ORDER BY aggregate_version",[orderId])).toEqual([{status:"RETRY"},{status:"PENDING"}]);
  await fx.q("UPDATE outbox_events SET next_retry_at=now()-interval '1 second' WHERE aggregate_id=$1 AND status='RETRY'",[orderId]);
  const mirror = new MockMirrorAdapter();
  expect(await runOutboxBatch(repo,mirror,policy,10)).toMatchObject({claimed:2,sent:2});
  expect(mirror.read(orderNumber)).toMatchObject({version:BigInt(2),fields:{status:"PAID",seatCount:1,totalAmount:40000,showSessionId:w.sessionId}});
  expect(await domain()).toEqual(before);
});
