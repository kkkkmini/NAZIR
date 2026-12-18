import { beforeAll, afterAll, it, expect, inject } from "vitest";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../../src/generated/prisma/client";
import { cloneTestDb, destroyTestDb, resolveTestServer, type TestDb } from "./helpers/pg";
import { bookingFixtures } from "./helpers/booking";
import { reviewShowRetention } from "../../../src/server/privacy/retention-review";

let db: TestDb;
let prisma: PrismaClient;
let fx: ReturnType<typeof bookingFixtures>;
beforeAll(async () => {
  db = await cloneTestDb(resolveTestServer(), inject("templateDb"));
  prisma = new PrismaClient({adapter: new PrismaPg({connectionString:db.url})});
  fx = bookingFixtures(db, () => prisma);
});
afterAll(async () => { await prisma?.$disconnect(); if (db) await destroyTestDb(db); });

it("never treats an upcoming show, or an order with open work, as a retention review candidate", async () => {
  const w = await fx.world({prices:[40000]});
  const p = await fx.person();
  const a = await fx.createFor(p,w,w.seats);
  const [show] = await fx.q("SELECT show_id FROM show_sessions WHERE id=$1",[w.sessionId]);
  const report = await reviewShowRetention(fx.q,show.show_id);
  expect(report).toMatchObject({elapsed:false,showClosed:false,ordersWithContactData:1,ordersWithKnownOpenWork:1,ordersForContactReview:0});
  expect(JSON.stringify(report)).not.toContain(a.body.orderId);
  expect((await fx.state(a.body.orderId)).status).toBe("PENDING");
});

it("requires all performances to be closed and the final end plus 30 days to pass", async () => {
  const time = Date.now() - 32*86400_000;
  const w = await fx.world({session:{starts_at:new Date(time-3600_000),ends_at:new Date(time),sales_status:"CLOSED"},prices:[]});
  const [show] = await fx.q("SELECT show_id FROM show_sessions WHERE id=$1",[w.sessionId]);
  expect((await reviewShowRetention(fx.q,show.show_id)).elapsed).toBe(false);
  await fx.q("UPDATE shows SET status='CLOSED' WHERE id=$1",[show.show_id]);
  const report = await reviewShowRetention(fx.q,show.show_id);
  expect(report).toMatchObject({showClosed:true,allSessionsClosed:true,elapsed:true,ordersForContactReview:0});
  expect(new Date(report.reviewAfter!).getTime()-new Date(report.lastPerformanceEnd!).getTime()).toBe(30*86400_000);
});
