import { randomBytes } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { PrismaClient } from "../../../src/generated/prisma/client";
import { loadDbPoolConfig } from "../../../src/server/config/db-pool-config";
import { buildPgPoolConfig } from "../../../src/server/db/pg-adapter";
import { bookingFixtures } from "./helpers/booking";
import { cloneTestDb, destroyTestDb, resolveTestServer, type TestDb } from "./helpers/pg";
import { classifyTouch } from "../../../src/shared/marketing";
import { consentVisitor, recordVisit, attributeOrder, withdrawVisitor, deleteExpiredVisitors } from "../../../src/server/marketing/store";

let prisma:PrismaClient;
let db:TestDb;
vi.mock("../../../src/server/db/client",()=>({getPrisma:()=>prisma}));
vi.mock("../../../src/shared/marketing",async importOriginal=>({...await importOriginal<typeof import("../../../src/shared/marketing")>(),MARKETING_RETENTION_END:"2099-03-17T00:00:00+09:00"}));
const server=resolveTestServer();
beforeAll(async()=>{
  db=await cloneTestDb(server,inject("templateDb"));
  prisma=new PrismaClient({adapter:new PrismaPg(buildPgPoolConfig(db.url,"DATABASE_URL",loadDbPoolConfig({},"test")))});
});
afterAll(async()=>{
  await prisma?.$disconnect();
  if(db) await destroyTestDb(db);
});
describe("retention and order attribution against a real database",()=>{
  it("keeps first touch, deduplicates direct refresh, snapshots last touch, preserves orders on withdrawal",async()=>{
    const f=bookingFixtures(db,()=>prisma);
    const world=await f.world();
    const old=await f.createFor(await f.person(),world,[world.seats[0]]);
    const token=randomBytes(32).toString("base64url");
    const first=classifyTouch({source:"instagram",medium:"social",campaign:"couple_2027"})!;
    const last=classifyTouch({source:"naver",medium:"organic"})!;
    expect(await recordVisit(token,first)).toBe(false);
    await consentVisitor(token,first);
    expect(await recordVisit(token,classifyTouch({}))).toBe(true);
    expect(await prisma.marketingVisit.count()).toBe(1);
    await recordVisit(token,last);
    expect(await prisma.marketingVisit.count()).toBe(2);
    const order=await f.createFor(await f.person(),world,[world.seats[1]]);
    await attributeOrder(token,order.body.orderId);
    await attributeOrder(token,order.body.orderId);
    const snapshot=await prisma.marketingOrderAttribution.findUniqueOrThrow({where:{orderId:order.body.orderId}});
    expect(snapshot.firstTouch).toEqual(first);
    expect(snapshot.lastTouch).toEqual(last);
    expect(await prisma.marketingOrderAttribution.findUnique({where:{orderId:old.body.orderId}})).toBeNull();
    await recordVisit(token,classifyTouch({source:"kakao",medium:"share"}));
    expect(await prisma.marketingOrderAttribution.findUnique({where:{orderId:order.body.orderId}})).toEqual(snapshot);
    await withdrawVisitor(token);
    expect(await prisma.marketingVisitor.count()).toBe(0);
    expect(await prisma.marketingVisit.count()).toBe(0);
    expect(await prisma.marketingOrderAttribution.count()).toBe(0);
    expect(await prisma.order.count({where:{id:{in:[old.body.orderId,order.body.orderId]}}})).toBe(2);
    expect(await recordVisit(token,first)).toBe(false);
  });
  it("purges expired records, not bookings",async()=>{
    await prisma.marketingVisitor.create({data:{tokenHash:"a".repeat(64),consentVersion:"test",consentedAt:new Date(0),expiresAt:new Date(1000)}});
    const result=await deleteExpiredVisitors();
    expect(result.count).toBe(1);
  });
});
