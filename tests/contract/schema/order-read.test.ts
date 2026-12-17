/** Step 7: real PostgreSQL through the shared Prisma transaction runner. */
import { randomBytes, randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { PrismaClient } from "../../../src/generated/prisma/client";
import { loadDbPoolConfig } from "../../../src/server/config/db-pool-config";
import { buildPgPoolConfig } from "../../../src/server/db/pg-adapter";
import { getMyQuota, handleMyQuota } from "../../../src/server/booking/quota-read";
import { cancelOrder,expireOrder } from "../../../src/server/booking/order-lifecycle";
import { handleOrderRead } from "../../../src/server/booking/order-read-route";
import { readCredentials } from "../../../src/server/booking/order-read-access";
import { getOrder, getConfirmation, listOrders } from "../../../src/server/booking/order-read";
import { sha256Hex } from "../../../src/server/lib/crypto/hmac";
import { enterConfirm } from "../../../src/server/payments/tx1";
import { confirmSale } from "../../../src/server/payments/tx2-sale";
import { bookingFixtures, testRing, type BookingPerson } from "./helpers/booking";
import { mkOrder, mkPayment } from "./helpers/fixtures";
import { cloneTestDb, destroyTestDb, resolveTestServer, type TestDb } from "./helpers/pg";

const server = resolveTestServer();
let db: TestDb;
let prisma: PrismaClient;
let fx: ReturnType<typeof bookingFixtures>;
const piiKeys = testRing("PII");
beforeAll(async () => {
  db = await cloneTestDb(server, inject("templateDb"));
  prisma = new PrismaClient({ adapter: new PrismaPg(buildPgPoolConfig(db.url, "DATABASE_URL", loadDbPoolConfig({}, "test"))) });
  fx = bookingFixtures(db, () => prisma, piiKeys);
});
afterAll(async () => {
  await prisma.$disconnect();
  await destroyTestDb(db);
});

const cookies = (p: Pick<BookingPerson, "binding" | "token">) =>
  "__Host-nz_bind=" + p.binding + "; __Host-nz_idv=" + p.token;
const creds = (p: BookingPerson) => readCredentials(cookies(p));
const deps = () => fx.txDeps();
async function order() {
  const w = await fx.world({ prices: [100000, 110000] });
  const p = await fx.person();
  const r = await fx.createFor(p, w, w.seats);
  const id = r.body.orderId;
  const access = r.access!;
  const accessCookie = access.cookieName + "=" + access.token;
  const bindingCookie = "__Host-nz_bind=" + p.binding;
  return { w, p, r, id, accessCookie, bindingCookie };
}
async function lookup(subjectId: string) {
  const token = randomBytes(32).toString("base64url");
  const binding = randomBytes(32).toString("base64url");
  await fx.q(
    "WITH v AS (INSERT INTO identity_verifications (purpose, provider, provider_transaction_id, browser_binding_hash, state_nonce_hash, status, identity_subject_id, expires_at) " +
    "VALUES ('LOOKUP','MOCK',$1,$2,$3,'CONSUMED',$4,now() + interval '10 min') RETURNING id) " +
    "INSERT INTO identity_sessions (identity_verification_id, identity_subject_id, purpose, token_hash, browser_binding_hash, status, expires_at) " +
    "SELECT v.id,$4,'LOOKUP',$5,$2,'ACTIVE',now() + interval '10 min' FROM v",
    ["lookup-" + randomUUID(), sha256Hex(binding), "nonce-" + randomUUID(), subjectId, sha256Hex(token)],
  );
  return readCredentials(cookies({ token, binding }));
}
describe("audience order reads on PostgreSQL", () => {
  it("returns only the authenticated subject's orders, snapshot prices and matching seat labels", async () => {
    const a = await order();
    await order();
    const list = await listOrders(deps(), creds(a.p), 1);
    expect(list.orders.map(o => o.orderId)).toEqual([a.id]);
    expect(list.hasMore).toBe(false);
    expect(list.viewer.purpose).toBe("BOOKING");
    expect(list.orders[0]).toMatchObject({ canPay: true, canCancel: true });
    const detail = await getOrder(deps(), creds(a.p), a.id);
    expect(detail).toMatchObject({ orderId: a.id, status: "PENDING", totalAmount: 210000, currency: "KRW", sessionId: a.w.sessionId });
    expect(detail.items.map(i => ({ sessionSeatId: i.sessionSeatId, seatLabel: i.seatLabel, price: i.price }))).toEqual(a.r.body.items);
    expect(Number.isFinite(Date.parse(detail.serverNow))).toBe(true);
    expect(JSON.stringify(detail)).not.toMatch(/customerName|customerPhone|customerEmail|identitySubjectId|tokenHash|qrTokenHash|adminMemo|providerPaymentId/);
    expect((await listOrders(deps(), creds(a.p), 2)).orders).toEqual([]);
  });

  it("permits a fresh LOOKUP session for the same subject", async () => {
    const a = await order();
    const c = await lookup(a.p.subjectId);
    expect((await listOrders(deps(), c, 1)).orders.map(o => o.orderId)).toEqual([a.id]);
    expect(await getOrder(deps(), c, a.id)).toMatchObject({ orderId: a.id, canPay: false, canCancel: false, viewer: { purpose: "LOOKUP" } });
  });

  it("does not disclose another subject's order or nonexistent order", async () => {
    const a = await order();
    const stranger = await fx.person();
    await expect(getOrder(deps(), creds(stranger), a.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(getOrder(deps(), creds(stranger), randomUUID())).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("rejects a copied identity token and records valid use without changing expiry", async () => {
    const a = await order();
    const stranger = await fx.person();
    const c = readCredentials(cookies({ binding: stranger.binding, token: a.p.token }));
    await expect(listOrders(deps(), c, 1)).rejects.toMatchObject({ code: "BROWSER_BINDING_MISMATCH" });
    const [before] = await fx.q<{ expires_at: Date }>("SELECT expires_at FROM identity_sessions WHERE id=$1", [a.p.sessionId]);
    await getOrder(deps(), creds(a.p), a.id);
    const [after] = await fx.q<{ expires_at: Date; last_used_at: Date }>("SELECT expires_at,last_used_at FROM identity_sessions WHERE id=$1", [a.p.sessionId]);
    expect(after.expires_at).toEqual(before.expires_at);
    expect(after.last_used_at).not.toBeNull();
  });

  it("uses the order-bound cookie after identity expiry, but never for listing or another order", async () => {
    const a = await order();
    const b = await order();
    await fx.q("UPDATE identity_sessions SET expires_at=now()-interval '1 second' WHERE id=$1", [a.p.sessionId]);
    const c = readCredentials(cookies(a.p) + "; " + a.accessCookie, a.id);
    expect(await getOrder(deps(), c, a.id)).toMatchObject({ orderId: a.id, canPay: false, canCancel: false, viewer: { purpose: "ORDER_ACCESS" } });
    // 제한된 주문 접근 경로는 이름 마스킹 유지
    const limited = await getOrder(deps(), c, a.id, () => piiKeys);
    expect(limited.customer?.name).toBeUndefined();
    await expect(listOrders(deps(), c, 1)).rejects.toMatchObject({ code: "IDENTITY_SESSION_REQUIRED" });
    await expect(getOrder(deps(), c, b.id)).rejects.toMatchObject({ code: "IDENTITY_SESSION_REQUIRED" });
  });

  it("rejects copied, expired and revoked order access sessions", async () => {
    const a = await order();
    const stranger = await fx.person();
    const copied = readCredentials("__Host-nz_bind=" + stranger.binding + "; " + a.accessCookie, a.id);
    await expect(getOrder(deps(), copied, a.id)).rejects.toMatchObject({ code: "BROWSER_BINDING_MISMATCH" });
    const c = readCredentials(a.bindingCookie + "; " + a.accessCookie, a.id);
    await fx.q("UPDATE order_access_sessions SET expires_at=now()-interval '1 second' WHERE order_id=$1", [a.id]);
    await expect(getOrder(deps(), c, a.id)).rejects.toMatchObject({ code: "IDENTITY_SESSION_REQUIRED" });
    await fx.q("UPDATE order_access_sessions SET expires_at=now()+interval '1 hour',status='REVOKED',revoked_at=now() WHERE order_id=$1", [a.id]);
    await expect(getOrder(deps(), c, a.id)).rejects.toMatchObject({ code: "IDENTITY_SESSION_REQUIRED" });
  });

  it("returns status guidance for PENDING, no-store for both success and denial, no state writes", async () => {
    const a = await order();
    const before = await fx.state(a.id);
    const r = await handleOrderRead(new Request("https://example.test/orders/" + a.id + "/confirmation", {
      headers: { cookie: cookies(a.p) },
    }), deps, "confirmation", a.id);
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(await r.json()).toEqual({ orderId: a.id, status: "PENDING", confirmation: null });
    expect(await fx.state(a.id)).toEqual(before);
    const denied = await handleOrderRead(new Request("https://example.test/orders/" + a.id), deps, "detail", a.id);
    expect(denied.status).toBe(401);
    expect(denied.headers.get("cache-control")).toBe("no-store");
  });

  it("disables payment for a short or expired hold and checks empty-list clock", async () => {
    const a = await order();
    await fx.q("UPDATE orders SET hold_expires_at=now()+interval '30 seconds' WHERE id=$1", [a.id]);
    expect(await getOrder(deps(), creds(a.p), a.id)).toMatchObject({ canPay: false, canCancel: true });
    await fx.makeDue(a.id);
    expect(await getOrder(deps(), creds(a.p), a.id)).toMatchObject({ status: "PENDING", canPay: false, canCancel: false });
    const empty = await listOrders(deps(), creds(await fx.person()), 1);
    expect(empty.orders).toEqual([]);
    expect(Number.isFinite(Date.parse(empty.serverNow!))).toBe(true);
  });

  it("rejects revoked identity sessions and hides payment/cancel for protected orders", async () => {
    const a = await order();
    const pay = await mkPayment(db, a.id, { requested_amount: 210000 });
    expect((await enterConfirm(deps(), { provider: "MOCK", merchantPaymentRef: pay.merchant_payment_ref as string,
      providerPaymentId: "pk_" + randomUUID().replace(/-/g, ""), amount: BigInt(210000) })).kind).toBe("confirming");
    expect(await getOrder(deps(), creds(a.p), a.id)).toMatchObject({ canPay: false, canCancel: false, latestPayment: { paymentId: pay.id, status: "CONFIRMING" } });
    await fx.q("UPDATE identity_sessions SET status='REVOKED',revoked_at=now() WHERE id=$1", [a.p.sessionId]);
    await expect(listOrders(deps(), creds(a.p), 1)).rejects.toMatchObject({ code: "IDENTITY_SESSION_REQUIRED" });
  });

  it("paginates own history deterministically without another subject's orders", async () => {
    const a = await order();
    const ref = { subjectId: a.p.subjectId, identitySessionId: a.p.sessionId, sessionId: a.w.sessionId };
    const expected: string[] = [a.id];
    for (let i = 0; i < 50; i++) {
      const o = await mkOrder(db, ref, { status: "CANCELED", closed_at: new Date(), created_at: new Date(Date.now() - (i + 1) * 60000) });
      expected.push(o.id as string);
    }
    await order();
    const first = await listOrders(deps(), creds(a.p), 1);
    const second = await listOrders(deps(), creds(a.p), 2);
    expect(first.hasMore).toBe(true);
    expect(first.orders.map(o => o.orderId)).toEqual(expected.slice(0, 50));
    expect(second.hasMore).toBe(false);
    expect(second.orders.map(o => o.orderId)).toEqual(expected.slice(50));
  });

  it("returns issued tickets only after the real Step 6 sale transition", async () => {
    const a = await order();
    const pay = await mkPayment(db, a.id, { requested_amount: 210000 });
    const key = "pk_" + randomUUID().replace(/-/g, "");
    const ref = pay.merchant_payment_ref as string;
    expect((await enterConfirm(deps(), { provider: "MOCK", merchantPaymentRef: ref, providerPaymentId: key, amount: BigInt(210000) })).kind).toBe("confirming");
    expect((await getConfirmation(deps(), creds(a.p), a.id)).confirmation).toBeNull();
    await confirmSale(deps(), {
      provider: "MOCK", source: "RETURN",
      approved: { providerPaymentId: key, merchantPaymentRef: ref, merchantId: "test_mid_read",
        approvedAmount: BigInt(210000), currency: "KRW", approvedAt: new Date(),
        pgTransactionId: "txn_" + randomUUID().replace(/-/g, ""), methodType: "CARD",
        methodRaw: "카드", cardCompany: "SHINHAN", easyPayProvider: null, unmapped: [] },
    }, { allowList: { card: true, cardCompanies: ["SHINHAN"], easyPayProviders: [] }, expectedMerchantIds: ["test_mid_read"] });
    const result = await getConfirmation(deps(), creds(a.p), a.id, () => piiKeys);
    expect(result.status).toBe("PAID");
    expect(result.confirmation?.items).toHaveLength(2);
    expect(result.confirmation?.validTicketAmount).toBe(210000);
    // 본인인증 세션(BOOKING)으로 자기 주문: 이름 전체(2026-12-05 승인) + 기존 마스킹 값. 휴대전화는 뒤 4자리만.
    expect(result.confirmation?.customer).toEqual({ nameMasked: "홍*동", phoneLast4: "5678", name: "홍길동" });
    expect(result.confirmation?.payment).toMatchObject({ methodLabel: "신용·체크카드" });
    expect(result.confirmation?.latestPayment).toEqual({ paymentId: pay.id, status: "SUCCEEDED" });
    expect(result.confirmation).toMatchObject({ canPay: false, canCancel: false });
    expect(JSON.stringify(result)).not.toContain("01012345678");
    expect((await getOrder(deps(), creds(a.p), a.id, () => piiKeys, true)).customer?.phone).toBe("01012345678");
    expect((await getOrder(deps(), creds(a.p), a.id, () => piiKeys)).customer?.phone).toBeUndefined();
    expect((await getOrder(deps(), readCredentials(a.bindingCookie + "; " + a.accessCookie, a.id), a.id, () => piiKeys, true)).customer?.phone).toBeUndefined();
    // 이름 전체는 customer.name 한 곳에만(본인 세션). 그 밖의 필드에 새지 않는다.
    expect(JSON.stringify({ ...result, confirmation: { ...result.confirmation, customer: undefined } })).not.toContain("홍길동");
    expect(result.confirmation?.items.every(i => i.ticketStatus === "ISSUED" && !!i.ticketNumber)).toBe(true);
    expect(JSON.stringify(result)).not.toContain(key);

    // Read-model fixture only: simulate the ticket state after a partial refund.
    // Step 8 owns the actual refund transaction, its ledger and seat release.
    const voided = result.confirmation!.items[0];
    await fx.q("UPDATE tickets SET status='VOID',voided_at=now() WHERE ticket_number=$1", [voided.ticketNumber]);
    const partial = await getConfirmation(deps(), creds(a.p), a.id, () => piiKeys);
    expect(partial.confirmation?.items).toHaveLength(1);
    expect(partial.confirmation?.items[0].ticketNumber).not.toBe(voided.ticketNumber);
    expect(partial.confirmation?.totalAmount).toBe(210000);
    expect(partial.confirmation?.validTicketAmount).toBe(210000 - voided.price);
  });
});


describe("BOOKING quota read on PostgreSQL", () => {
  it("does not create a quota on read; reports committed active order and snapshotted limit", async () => {
    const w = await fx.world({ session: { max_seats_per_order: 10 } });
    const p = await fx.person();
    expect(await getMyQuota(deps(), creds(p), w.sessionId)).toEqual({ seatLimit: 10, countedSeats: 0, remaining: 10, activeOrderId: null });
    expect(await fx.q("SELECT 1 FROM purchase_quotas WHERE identity_subject_id=$1 AND show_session_id=$2", [p.subjectId, w.sessionId])).toHaveLength(0);
    const r = await fx.createFor(p, w, w.seats.slice(0, 2));
    expect(await getMyQuota(deps(), creds(p), w.sessionId)).toEqual({ seatLimit: 10, countedSeats: 2, remaining: 10, activeOrderId: r.body.orderId });
    const other = await fx.person();
    expect(await getMyQuota(deps(), creds(other), w.sessionId)).toEqual({ seatLimit: 10, countedSeats: 0, remaining: 10, activeOrderId: null });
    await cancelOrder(deps(), r.body.orderId, { tokenHash: sha256Hex(p.token), bindingHash: sha256Hex(p.binding) });
    expect(await getMyQuota(deps(), creds(p), w.sessionId)).toEqual({ seatLimit: 10, countedSeats: 0, remaining: 10, activeOrderId: null });
  });
  it("rejects LOOKUP, order-only credentials, copied tokens and unknown sessions", async () => {
    const a = await order();
    await expect(getMyQuota(deps(), await lookup(a.p.subjectId), a.w.sessionId)).rejects.toMatchObject({ code: "SESSION_PURPOSE_MISMATCH" });
    await expect(getMyQuota(deps(), readCredentials(a.bindingCookie + "; " + a.accessCookie, a.id), a.w.sessionId)).rejects.toMatchObject({ code: "IDENTITY_SESSION_REQUIRED" });
    const other = await fx.person();
    await expect(getMyQuota(deps(), readCredentials(cookies({ token: a.p.token, binding: other.binding })), a.w.sessionId)).rejects.toMatchObject({ code: "BROWSER_BINDING_MISMATCH" });
    await expect(getMyQuota(deps(), creds(a.p), randomUUID())).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("returns private quota response and rejects malformed or unauthenticated requests", async () => {
    const a = await order();
    const req = new Request("https://example.test", { headers: { cookie: cookies(a.p) } });
    const response = await handleMyQuota(req, deps, a.w.sessionId);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ countedSeats: 2, activeOrderId: a.id });
    expect((await handleMyQuota(req, deps, "invalid")).status).toBe(400);
    expect((await handleMyQuota(new Request("https://example.test"), deps, a.w.sessionId)).status).toBe(401);
  });
});


describe("Q-037 terminal order reads",()=>{
  it.each(["CANCELED","EXPIRED"] as const)("preserves read-only access for %s until the existing credential expires",async(status)=>{
    const a=await order();
    if(status==="CANCELED")await cancelOrder(deps(),a.id,{tokenHash:sha256Hex(a.p.token),bindingHash:sha256Hex(a.p.binding)});
    else{await fx.makeDue(a.id);await expireOrder(deps(),a.id);}
    const before=await fx.state(a.id);
    const existing=creds(a.p);
    expect(await getOrder(deps(),existing,a.id)).toMatchObject({status,canPay:false,canCancel:false});
    expect(await getConfirmation(deps(),existing,a.id)).toEqual({orderId:a.id,status,confirmation:null});
    const access=readCredentials(a.bindingCookie+"; "+a.accessCookie,a.id);
    expect(await getOrder(deps(),access,a.id)).toMatchObject({status,canPay:false,canCancel:false,viewer:{purpose:"ORDER_ACCESS"}});
    expect(await getOrder(deps(),await lookup(a.p.subjectId),a.id)).toMatchObject({status,canPay:false,canCancel:false});
    expect(await fx.state(a.id)).toEqual(before);
    await fx.q("UPDATE order_access_sessions SET expires_at=now()-interval '1 second' WHERE order_id=$1",[a.id]);
    await expect(getOrder(deps(),access,a.id)).rejects.toMatchObject({code:"IDENTITY_SESSION_REQUIRED"});
  });
});
