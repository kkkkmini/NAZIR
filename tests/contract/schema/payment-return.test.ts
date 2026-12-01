/**
 * RT-01~08, PS-01~04 (Step 6 unit 5, API §3.4 / §4.7 / §4.8) — the Toss return route end to end (real Toss adapter
 * with a stubbed fetch standing in for the PG, real PostgreSQL, Step 5 runner) and the payment status API.
 * Not a Sandbox test: the Toss answers are the documented shapes (toss-mapping), not live PG responses.
 */
import { paymentStartRateLimit } from "./helpers/fixtures";
import { randomBytes, randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { PrismaClient } from "../../../src/generated/prisma/client";
import { idempotencyKeyHash } from "../../../src/server/booking/idempotency";
import { loadDbPoolConfig } from "../../../src/server/config/db-pool-config";
import { buildPgPoolConfig } from "../../../src/server/db/pg-adapter";
import { BINDING_COOKIE, IDENTITY_SESSION_COOKIE } from "../../../src/server/lib/cookies";
import { sha256Hex } from "../../../src/server/lib/crypto/hmac";
import { handlePaymentStatus } from "../../../src/server/payments/payment-status";
import { handleOrderRead } from "../../../src/server/booking/order-read-route";
import { TossPaymentProvider, type FetchLike } from "../../../src/server/payments/providers/toss";
import { handleTossReturn } from "../../../src/server/payments/return-route";
import { startPayment } from "../../../src/server/payments/start-payment";
import type { ApprovalPolicy } from "../../../src/server/payments/state-machine";
import { bookingFixtures, type BookingPerson } from "./helpers/booking";
import { cloneTestDb, destroyTestDb, resolveTestServer, type TestDb } from "./helpers/pg";

const server = resolveTestServer();
const ORIGIN = "http://localhost:3000";
const MID = "tosspayments_fixture";
const POLICY: ApprovalPolicy = { allowList: { card: true, cardCompanies: ["SHINHAN"], easyPayProviders: ["TOSSPAY", "NAVERPAY"] }, expectedMerchantIds: [MID] };
let db: TestDb;
let prisma: PrismaClient;
let fx: ReturnType<typeof bookingFixtures>;
beforeAll(async () => {
  db = await cloneTestDb(server, inject("templateDb"));
  prisma = new PrismaClient({ adapter: new PrismaPg(buildPgPoolConfig(db.url, "DATABASE_URL", { ...loadDbPoolConfig({}, "test"), poolMax: 20 })) });
  fx = bookingFixtures(db, () => prisma);
});
afterAll(async () => {
  await prisma.$disconnect();
  await destroyTestDb(db);
});
afterEach(() => vi.restoreAllMocks());
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A stand-in for the Toss API: answers confirm with a DONE payment for exactly what was sent, or a fixed reply. */
function pg(c: Case, reply?: (body: Row) => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f: FetchLike = async (url, init) => {
    calls.push({ url, init });
    if (init.method === "GET") return Response.json({
      paymentKey: c.key, orderId: c.ref, totalAmount: c.total, currency: "KRW", mId: MID, status: "IN_PROGRESS",
    });
    const b = JSON.parse(String(init.body ?? "{}"));
    if (reply) return reply(b);
    return Response.json({
      paymentKey: b.paymentKey,
      orderId: b.orderId,
      mId: MID,
      currency: "KRW",
      method: "카드",
      totalAmount: b.amount,
      status: "DONE",
      approvedAt: new Date().toISOString(),
      lastTransactionKey: `txrd_${randomUUID().replace(/-/g, "")}`,
      card: { issuerCode: "41" },
      easyPay: null,
    });
  };
  return { f, calls };
}

interface Case {
  p: BookingPerson;
  orderId: string;
  paymentId: string;
  ref: string;
  total: number;
  key: string;
  nonce: string;
  accessCookie: string;
}
async function started(): Promise<Case> {
  const w = await fx.world();
  const p = await fx.person();
  const r = await fx.createFor(p, w, w.seats.slice(0, 2));
  const orderId = r.body.orderId as string;
  const st = await startPayment(
    { tx: fx.txDeps(), provider: "toss", clientKey: "test_gck_fixture_only", variantKey: null, rateLimit: paymentStartRateLimit, methods: { enabled: ["CARD"], cardCompanies: ["SHINHAN"] }, appOrigin: ORIGIN },
    { orderId, sessionTokenHash: sha256Hex(p.token), bindingHash: sha256Hex(p.binding), idempotencyKeyHash: idempotencyKeyHash(randomUUID()), method: { methodType: "CARD" } },
  );
  return { p, orderId, paymentId: st.body.paymentId, ref: st.body.checkout.orderId, total: r.body.totalAmount as number, key: `tgen_${randomUUID().replace(/-/g, "")}`, nonce: new URL(st.body.checkout.successUrl).searchParams.get("rn")!, accessCookie: r.access!.cookieName + "=" + r.access!.token };
}
const back = async (result: string, qs: string, f: FetchLike | null) => {
  const res = await handleTossReturn(new Request(`${ORIGIN}/api/v1/payments/return/toss/${result}?${qs}`), { result }, {
    appOrigin: () => ORIGIN,
    tx: () => fx.txDeps(),
    flow: () => (f ? { tx: fx.txDeps(), provider: new TossPaymentProvider({ secretKey: "test_gsk_fixture_only", fetch: f, confirmTimeoutMs: 2000 }), policy: POLICY } : null),
  });
  return { status: res.status, location: res.headers.get("location") ?? "" };
};
const okQs = (c: Case, o: { amount?: number | string; key?: string } = {}) => `paymentType=NORMAL&orderId=${c.ref}&paymentKey=${o.key ?? c.key}&amount=${o.amount ?? c.total}&rn=${c.nonce}`;
async function state(orderId: string) {
  const [o] = await fx.q(
    `SELECT o.status, o.hold_expires_at,
            (SELECT json_agg(json_build_object('status', p.status, 'role', p.role, 'key', p.provider_payment_id) ORDER BY p.created_at) FROM payments p WHERE p.order_id = o.id) AS payments,
            (SELECT array_agg(h.status ORDER BY h.id) FROM seat_holds h WHERE h.order_id = o.id) AS holds,
            (SELECT count(*)::int FROM tickets t JOIN order_items i ON i.id = t.order_item_id WHERE i.order_id = o.id) AS tickets
       FROM orders o WHERE o.id = $1`,
    [orderId],
  );
  return o;
}

describe("Toss success / fail return route", () => {
  it("RT-01 success → Tx1 → confirm (Basic auth, DB amount) → sale; 303 to the result page without any PG value; logs carry no key", async () => {
    const c = await started();
    const logs: string[] = [];
    for (const m of ["log", "warn", "error", "info"] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logs.push(a.map(String).join(" ")));
    const { f, calls } = pg(c);
    const r = await back("success", okQs(c), f);
    expect(r).toEqual({ status: 303, location: `${ORIGIN}/booking/orders/${c.orderId}/result?return=success` });
    expect(r.location).not.toContain(c.key);
    expect(calls.map(({ init }) => init.method)).toEqual(["GET", "POST"]);
    expect(JSON.parse(String(calls[1].init.body))).toEqual({ paymentKey: c.key, orderId: c.ref, amount: c.total });
    expect(await state(c.orderId)).toMatchObject({ status: "PAID", tickets: 2, holds: ["CONVERTED", "CONVERTED"] });
    expect(logs.join("\n")).not.toMatch(new RegExp(`${c.key}|gsk|Basic `));
  });

  it("RT-02 a refresh of the success URL after the sale → same redirect, no second confirm", async () => {
    const c = await started();
    const { f, calls } = pg(c);
    await back("success", okQs(c), f);
    const r = await back("success", okQs(c), f);
    expect(r.location).toBe(`${ORIGIN}/booking/orders/${c.orderId}/result?return=success`);
    expect(calls.map(({ init }) => init.method)).toEqual(["GET", "POST"]);
  });

  it("RT-03 malformed / tampered parameters: nothing written, no PG call", async () => {
    const c = await started();
    const before = await state(c.orderId);
    const { f, calls } = pg(c);
    for (const qs of [`orderId=${c.ref}&amount=${c.total}`, `orderId=${c.ref}&paymentKey=${c.key}&amount=12abc`, `orderId=${c.ref}&paymentKey=${c.key}&amount=-5`, `orderId=${c.ref}&paymentKey=${"k".repeat(201)}&amount=${c.total}`]) {
      expect((await back("success", qs, f)).location).toBe(`${ORIGIN}/booking/orders/${c.orderId}/result?return=success`);
    }
    expect((await back("success", okQs(c, { amount: 1000 }), f)).location).toBe(`${ORIGIN}/booking/orders/${c.orderId}/result?return=success`); // A-055
    expect((await back("success", `orderId=nzp_bad&paymentKey=${c.key}&amount=${c.total}`, f)).location).toBe(`${ORIGIN}/booking?payment=unknown`);
    await back("success", okQs(c).replace(c.nonce, "x".repeat(43)), f);
    await back("success", okQs(c) + `&rn=${c.nonce}`, f);
    expect(calls).toHaveLength(0);
    expect(await state(c.orderId)).toEqual(before);
  });

  it("keeps READY when the pre-confirm lookup is unavailable or describes a different order", async () => {
    const c = await started();
    const before = await state(c.orderId);
    for (const reply of [
      new Response("", { status: 503 }),
      Response.json({ paymentKey: c.key, orderId: "nzp_other", totalAmount: c.total, mId: MID, currency: "KRW", status: "IN_PROGRESS" }),
    ]) {
      const lookup = vi.fn<FetchLike>(async () => reply);
      await back("success", okQs(c), lookup);
      expect(lookup.mock.calls.map(([, init]) => init.method)).toEqual(["GET"]);
      expect(await state(c.orderId)).toEqual(before);
    }
  });

  it("RT-04 fail URL is not failure evidence: READY / PENDING / deadline unchanged; on a CONFIRMING attempt nothing changes either", async () => {
    const c = await started();
    const before = await state(c.orderId);
    expect((await back("fail", `code=PAY_PROCESS_CANCELED&message=x&orderId=${c.ref}`, null)).location).toBe(`${ORIGIN}/booking/orders/${c.orderId}/result?return=fail`);
    expect((await back("fail", "code=PAY_PROCESS_CANCELED&message=x", null)).location).toBe(`${ORIGIN}/booking?payment=unknown`);
    expect(await state(c.orderId)).toEqual(before);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await back("success", okQs(c), pg(c, () => new Response("", { status: 503 })).f); // → CONFIRMING (indeterminate)
    const mid = await state(c.orderId);
    expect(mid.status).toBe("PAYMENT_CONFIRMING");
    await back("fail", `code=REJECT_CARD_PAYMENT&message=x&orderId=${c.ref}`, null);
    expect(await state(c.orderId)).toEqual(mid);
  });

  it("RT-05 Toss documented refusal → FAILED, order PENDING (retry possible); 5xx / unknown 4xx / network error → protected CONFIRMING", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const d = await started();
    await back("success", okQs(d), pg(d, () => Response.json({ code: "REJECT_CARD_PAYMENT", message: "x" }, { status: 400 })).f);
    expect(await state(d.orderId)).toMatchObject({ status: "PENDING", holds: ["ACTIVE", "ACTIVE"], payments: [{ status: "FAILED", key: d.key }] });
    for (const reply of [() => new Response("oops", { status: 500 }), () => Response.json({ code: "NEW_CODE", message: "x" }, { status: 400 }), () => Promise.reject(new TypeError("fetch failed"))]) {
      const c = await started();
      await back("success", okQs(c), pg(c, reply).f);
      expect(await state(c.orderId)).toMatchObject({ status: "PAYMENT_CONFIRMING", holds: ["CONFIRMING", "CONFIRMING"], payments: [{ status: "CONFIRMING", key: c.key }], tickets: 0 });
    }
  });

  it("needs a matching ABORTED read after Toss reports EXPIRED_PAYMENT", async () => {
    for (const status of ["ABORTED", "EXPIRED", "IN_PROGRESS"]) {
      const c = await started();
      const { f } = pg(c, () => Response.json({ code: "EXPIRED_PAYMENT" }, { status: 400 }));
      let reads = 0;
      await back("success", okQs(c), (url, init) => {
        if (init.method === "GET" && ++reads === 2) return Promise.resolve(Response.json({
          paymentKey: c.key, orderId: c.ref, totalAmount: c.total, currency: "KRW", mId: MID, status,
        }));
        return f(url, init);
      });
      expect(await state(c.orderId)).toMatchObject({
        status: status === "ABORTED" ? "PENDING" : "PAYMENT_CONFIRMING",
        payments: [{ status: status === "ABORTED" ? "FAILED" : "CONFIRMING" }],
        tickets: 0,
      });
    }
  });

  it("RT-06 a Toss 200 for another paymentKey is never an approval (protected, no sale)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const c = await started();
    await back("success", okQs(c), pg(c, (b) => Response.json({ paymentKey: "tgen_other", orderId: b.orderId, status: "DONE", totalAmount: b.amount, mId: MID, method: "카드", currency: "KRW", approvedAt: new Date().toISOString() })).f);
    expect(await state(c.orderId)).toMatchObject({ status: "PAYMENT_CONFIRMING", tickets: 0 });
  });

  it("RT-07 environment without Toss (flow null): success is not processed, only redirected", async () => {
    const c = await started();
    const before = await state(c.orderId);
    expect((await back("success", okQs(c), null)).location).toBe(`${ORIGIN}/booking/orders/${c.orderId}/result?return=success`);
    expect(await state(c.orderId)).toEqual(before);
  });

  it("RT-08 a PG call slower than the confirm timeout → protected, then a later return with the same key sells", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const c = await started();
    const slow = pg(c, () => Promise.reject(new DOMException("timed out", "TimeoutError"))).f;
    await back("success", okQs(c), slow);
    expect((await state(c.orderId)).status).toBe("PAYMENT_CONFIRMING");
    const { f, calls } = pg(c);
    await back("success", okQs(c), f);
    expect((calls[1].init.headers as Record<string, string>)["Idempotency-Key"]).toBe(`nazir-confirm-${c.paymentId}`);
    expect(await state(c.orderId)).toMatchObject({ status: "PAID", tickets: 2 });
  });
});

describe("payment status API (§4.8)", () => {
  const get = async (p: BookingPerson | null, orderId: string, paymentId: string, o: { binding?: string; cookie?: string } = {}) => {
    const h = new Headers();
    if (o.cookie !== undefined) h.set("cookie", o.cookie);
    else if (p) h.set("cookie", `${BINDING_COOKIE}=${o.binding ?? p.binding}; ${IDENTITY_SESSION_COOKIE}=${p.token}`);
    const res = await handlePaymentStatus(new Request(`${ORIGIN}/api/v1/orders/${orderId}/payments/${paymentId}`, { headers: h }), { orderId, paymentId }, { tx: () => fx.txDeps() });
    const body = await res.json();
    return { status: res.status, body, code: body?.error?.code, cache: res.headers.get("cache-control") };
  };

  it("PS-01 owner sees DB payment + order status, no provider key / reference / amount evidence", async () => {
    const c = await started();
    await back("success", okQs(c), pg(c).f);
    const r = await get(c.p, c.orderId, c.paymentId);
    expect(r.status).toBe(200);
    expect(r.cache).toBe("no-store");
    expect(r.body).toMatchObject({ paymentId: c.paymentId, orderId: c.orderId, status: "SUCCEEDED", orderStatus: "PAID" });
    expect(Object.keys(r.body).sort()).toEqual(["holdExpiresAt", "message", "orderId", "orderStatus", "paymentId", "serverNow", "status"]);
    expect(JSON.stringify(r.body)).not.toContain(c.key);
    expect(JSON.stringify(r.body)).not.toContain(c.ref);
  });

  it("PS-02 other buyer / other order's payment 404; no cookies 401; copied session 401; bad id 400", async () => {
    const c = await started();
    const d = await started();
    const other = await fx.person();
    expect((await get(other, c.orderId, c.paymentId)).status).toBe(404);
    expect((await get(c.p, c.orderId, d.paymentId)).status).toBe(404);
    expect((await get(c.p, d.orderId, d.paymentId)).status).toBe(404);
    expect((await get(null, c.orderId, c.paymentId)).code).toBe("BROWSER_BINDING_REQUIRED");
    expect((await get(c.p, c.orderId, c.paymentId, { binding: randomBytes(32).toString("base64url") })).code).toBe("BROWSER_BINDING_MISMATCH");
    expect((await get(c.p, "nope", c.paymentId)).status).toBe(400);
  });

  it("PS-03 a LOOKUP session of the same subject may read; an expired session may not", async () => {
    const c = await started();
    const lookup = await fx.person({ subjectId: c.p.subjectId });
    await fx.q(
      `WITH s AS (UPDATE identity_sessions SET purpose = 'LOOKUP' WHERE id = $1 RETURNING identity_verification_id)
       UPDATE identity_verifications v SET purpose = 'LOOKUP' FROM s WHERE v.id = s.identity_verification_id`,
      [lookup.sessionId],
    );
    expect((await get(lookup, c.orderId, c.paymentId)).body.status).toBe("READY");
    await fx.q(`UPDATE identity_sessions SET expires_at = now() - interval '1 second' WHERE id = $1`, [lookup.sessionId]);
    expect((await get(lookup, c.orderId, c.paymentId)).code).toBe("IDENTITY_SESSION_REQUIRED");
  });

  it("PS-04 CONFIRMING past its 3-minute protection: the read runs Tx3 → PAYMENT_UNKNOWN, seats still protected; inside it, no change", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const c = await started();
    await back("success", okQs(c), pg(c, () => new Response("", { status: 502 })).f);
    expect((await get(c.p, c.orderId, c.paymentId)).body).toMatchObject({ status: "CONFIRMING", orderStatus: "PAYMENT_CONFIRMING" });
    await fx.q(`UPDATE orders SET confirm_protected_until = now() - interval '1 second' WHERE id = $1`, [c.orderId]);
    expect((await get(c.p, c.orderId, c.paymentId)).body).toMatchObject({ status: "UNKNOWN", orderStatus: "PAYMENT_UNKNOWN" });
    expect(await state(c.orderId)).toMatchObject({ status: "PAYMENT_UNKNOWN", holds: ["CONFIRMING", "CONFIRMING"], tickets: 0 });
  });

  it("INT67-01 successful confirm is visible through order-bound payment status and confirmation after identity expiry", async () => {
    const c = await started();
    await back("success", okQs(c), pg(c).f);
    await fx.q("UPDATE identity_sessions SET expires_at=now()-interval '1 second' WHERE id=$1", [c.p.sessionId]);
    const cookie = `${BINDING_COOKIE}=${c.p.binding}; ${c.accessCookie}`;
    const r = await get(null, c.orderId, c.paymentId, { cookie });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: "SUCCEEDED", orderStatus: "PAID" });
    const confirmation = await handleOrderRead(new Request(`${ORIGIN}/api/v1/orders/${c.orderId}/confirmation`, {
      headers: { cookie },
    }), () => fx.txDeps(), "confirmation", c.orderId);
    expect(confirmation.status).toBe(200);
    const body = await confirmation.json();
    expect(body.status).toBe("PAID");
    expect(body.confirmation.items).toHaveLength(2);
    expect(body.confirmation.items.every((item: {ticketStatus: string}) => item.ticketStatus === "ISSUED")).toBe(true);
    expect(JSON.stringify(body)).not.toContain(c.key);
    expect(JSON.stringify(body)).not.toContain(c.ref);
  });

  it("INT67-02 an order cookie never authorizes another order/payment or a copied, expired or revoked credential", async () => {
    const c = await started();
    const d = await started();
    const cookie = `${BINDING_COOKIE}=${c.p.binding}; ${c.accessCookie}`;
    expect((await get(null, c.orderId, c.paymentId, { cookie })).status).toBe(200);
    expect((await get(null, c.orderId, d.paymentId, { cookie })).status).toBe(404);
    expect((await get(null, d.orderId, d.paymentId, { cookie })).status).toBe(401);
    const copied = `${BINDING_COOKIE}=${d.p.binding}; ${c.accessCookie}`;
    expect((await get(null, c.orderId, c.paymentId, { cookie: copied })).code).toBe("BROWSER_BINDING_MISMATCH");
    await fx.q("UPDATE order_access_sessions SET expires_at=now()-interval '1 second' WHERE order_id=$1", [c.orderId]);
    expect((await get(null, c.orderId, c.paymentId, { cookie })).status).toBe(401);
    await fx.q("UPDATE order_access_sessions SET expires_at=now()+interval '1 hour',status='REVOKED',revoked_at=now() WHERE order_id=$1", [c.orderId]);
    expect((await get(null, c.orderId, c.paymentId, { cookie })).status).toBe(401);
  });

  it("INT67-03 order-cookie polling may run the existing Tx3 maintenance but never releases seats", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const c = await started();
    await back("success", okQs(c), pg(c, () => new Response("", { status: 502 })).f);
    await fx.q("UPDATE identity_sessions SET expires_at=now()-interval '1 second' WHERE id=$1", [c.p.sessionId]);
    await fx.q("UPDATE orders SET confirm_protected_until=now()-interval '1 second' WHERE id=$1", [c.orderId]);
    const cookie = `${BINDING_COOKIE}=${c.p.binding}; ${c.accessCookie}`;
    const r = await get(null, c.orderId, c.paymentId, { cookie });
    expect(r.body).toMatchObject({ status: "UNKNOWN", orderStatus: "PAYMENT_UNKNOWN" });
    expect(await state(c.orderId)).toMatchObject({ status: "PAYMENT_UNKNOWN", holds: ["CONFIRMING", "CONFIRMING"], tickets: 0 });
  });
});
