/**
 * PS-01~14 (Step 6 1차-A) — payment start (startPayment) against a REAL PostgreSQL through the Prisma adapter and the
 * Step 5 runner. Orders come from the real createOrder; Tx1 and Step 5 cancel / expiry run for real. No provider call.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { PrismaClient } from "../../../src/generated/prisma/client";
import { runExpiryBatch } from "../../../src/server/booking/expiry-job";
import { idempotencyKeyHash } from "../../../src/server/booking/idempotency";
import { cancelOrder } from "../../../src/server/booking/order-lifecycle";
import { loadDbPoolConfig } from "../../../src/server/config/db-pool-config";
import { buildPgPoolConfig } from "../../../src/server/db/pg-adapter";
import { sha256Hex } from "../../../src/server/lib/crypto/hmac";
import { DEV_PAYMENT_METHOD_CONFIG, type PaymentMethodConfig } from "../../../src/server/payments/method-config";
import { startPayment, type StartPaymentDeps } from "../../../src/server/payments/start-payment";
import { handleStartPayment } from "../../../src/server/payments/start-route";
import { BINDING_COOKIE, IDENTITY_SESSION_COOKIE } from "../../../src/server/lib/cookies";
import { issueCsrfToken } from "../../../src/server/lib/csrf";
import { loadSecurityConfig } from "../../../src/server/lib/secrets";
import { enterConfirm } from "../../../src/server/payments/tx1";
import { bookingFixtures, type BookingPerson } from "./helpers/booking";
import { cloneTestDb, destroyTestDb, resolveTestServer, type TestDb } from "./helpers/pg";

const server = resolveTestServer();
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

const ORIGIN = "https://nazir.example.invalid";
const deps = (methods: PaymentMethodConfig = DEV_PAYMENT_METHOD_CONFIG): StartPaymentDeps => ({
  tx: fx.txDeps(),
  methods,
  provider: "MOCK",
  clientKey: "mock_client_key",
  appOrigin: ORIGIN,
  orderName: (n) => `테스트 공연 ${n}매`,
  rateLimit: fx.orderDeps().rateLimit,
});
const start = (p: BookingPerson, orderId: string, method: "CARD" | "EASY_PAY" = "CARD", key = randomUUID(), d = deps()) =>
  startPayment(d, { orderId, method, sessionTokenHash: sha256Hex(p.token), bindingHash: sha256Hex(p.binding), idempotencyKeyHash: idempotencyKeyHash(key) });

async function pending(seats = 1) {
  const w = await fx.world();
  const p = await fx.person();
  const r = await fx.createFor(p, w, w.seats.slice(0, seats));
  return { p, w, orderId: r.body.orderId as string, total: BigInt(r.body.totalAmount as number) };
}
const payments = (orderId: string) =>
  fx.q<Record<string, any>>( // eslint-disable-line @typescript-eslint/no-explicit-any
    `SELECT id, status, provider, merchant_payment_ref, requested_method_type, method_type, requested_amount, return_nonce_hash, checkout_expires_at FROM payments WHERE order_id = $1 ORDER BY created_at, id`,
    [orderId],
  );
/** A LOOKUP session of the same subject in another browser (same shape as the booking fixture, purpose LOOKUP). */
async function lookupSessionFor(subjectId: string): Promise<BookingPerson> {
  const token = randomBytes(32).toString("base64url");
  const binding = randomBytes(32).toString("base64url");
  const [s] = await fx.q<{ id: string }>(
    `WITH v AS (
       INSERT INTO identity_verifications (purpose, provider, provider_transaction_id, browser_binding_hash, state_nonce_hash, status, identity_subject_id, expires_at, verified_at)
       VALUES ('LOOKUP', 'MOCK', $1, $2, $3, 'CONSUMED', $4, now() + interval '10 min', now()) RETURNING id)
     INSERT INTO identity_sessions (identity_verification_id, identity_subject_id, purpose, token_hash, browser_binding_hash, status, expires_at)
     SELECT v.id, $4, 'LOOKUP', $5, $2, 'ACTIVE', now() + interval '10 min' FROM v RETURNING id`,
    [`t-${randomUUID()}`, sha256Hex(binding), `n-${randomUUID()}`, subjectId, sha256Hex(token)],
  );
  return { subjectId, sessionId: s.id, token, binding };
}
const setRemaining = (orderId: string, ms: number) => fx.q(`UPDATE orders SET hold_expires_at = clock_timestamp() + $2::int * interval '1 millisecond' WHERE id = $1`, [orderId, ms]);

describe("startPayment", () => {
  it("PS-01 creates one READY attempt: server amount, fixed requested method, 192-bit ref, checkout_expires_at = hold_expires_at, hashed nonce", async () => {
    const o = await pending(2);
    const r = await start(o.p, o.orderId, "EASY_PAY");
    expect(r).toMatchObject({ status: 201, replayed: false, canceledReady: [] });
    const [row] = await payments(o.orderId);
    const [ord] = await fx.q(`SELECT total_amount, hold_expires_at FROM orders WHERE id = $1`, [o.orderId]);
    expect(row).toMatchObject({ status: "READY", provider: "MOCK", requested_method_type: "EASY_PAY", method_type: "EASY_PAY" });
    expect(BigInt(row.requested_amount)).toBe(BigInt(ord.total_amount));
    expect(row.merchant_payment_ref).toMatch(/^nzp_[A-Za-z0-9_-]{32}$/);
    expect(row.return_nonce_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(new Date(row.checkout_expires_at).getTime()).toBe(new Date(ord.hold_expires_at).getTime());
    expect(r.body).toEqual({
      paymentId: row.id,
      checkoutExpiresAt: new Date(ord.hold_expires_at).toISOString(),
      checkout: {
        provider: "MOCK",
        clientKey: "mock_client_key",
        customerKey: "ANONYMOUS",
        orderId: row.merchant_payment_ref,
        orderName: "테스트 공연 2매",
        amount: { value: Number(ord.total_amount), currency: "KRW" },
        variantKey: DEV_PAYMENT_METHOD_CONFIG.easyPay!.variantKey,
        successUrl: expect.stringMatching(new RegExp(`^${ORIGIN}/payments/return/mock/success\\?rn=[A-Za-z0-9_-]{43}$`)),
        failUrl: expect.stringMatching(new RegExp(`^${ORIGIN}/payments/return/mock/fail\\?rn=[A-Za-z0-9_-]{43}$`)),
      },
    });
  });

  it("PS-02 idempotent: the same key replays the same body and writes nothing; the same key for another method → 409 IDEMPOTENCY_KEY_REUSED", async () => {
    const o = await pending();
    const key = randomUUID();
    const a = await start(o.p, o.orderId, "CARD", key);
    const b = await start(o.p, o.orderId, "CARD", key);
    expect(b).toMatchObject({ replayed: true, body: a.body });
    expect(await payments(o.orderId)).toHaveLength(1);
    await expect(start(o.p, o.orderId, "EASY_PAY", key)).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
  });

  it("PS-03 concurrent requests with the same key: one attempt, every answer the same payment", async () => {
    const o = await pending();
    const key = randomUUID();
    const rs = await Promise.all(Array.from({ length: 6 }, () => start(o.p, o.orderId, "CARD", key)));
    expect(new Set(rs.map((r) => r.body.paymentId)).size).toBe(1);
    expect(rs.filter((r) => !r.replayed)).toHaveLength(1);
    expect(await payments(o.orderId)).toHaveLength(1);
  });

  it("PS-04 a new key replaces the READY attempt (old CANCELED, new READY, one in flight)", async () => {
    const o = await pending();
    const a = await start(o.p, o.orderId);
    const b = await start(o.p, o.orderId, "EASY_PAY");
    expect(b.canceledReady).toEqual([a.body.paymentId]);
    expect((await payments(o.orderId)).map((r) => r.status)).toEqual(["CANCELED", "READY"]);
    expect(b.body.checkout.orderId).not.toBe(a.body.checkout.orderId);
  });

  it("PS-05 concurrent starts with different keys serialise on the order lock: exactly one READY remains", async () => {
    const o = await pending();
    await Promise.all(Array.from({ length: 5 }, () => start(o.p, o.orderId)));
    const rows = await payments(o.orderId);
    expect(rows).toHaveLength(5);
    expect(rows.filter((r) => r.status === "READY")).toHaveLength(1);
    expect(rows.filter((r) => r.status === "CANCELED")).toHaveLength(4);
  });

  it("PS-06 a confirm-started attempt (Tx1 passed) blocks a new start: 409 PAYMENT_IN_PROGRESS, nothing written", async () => {
    const o = await pending();
    const a = await start(o.p, o.orderId);
    expect((await enterConfirm(fx.txDeps(), { provider: "MOCK", merchantPaymentRef: a.body.checkout.orderId, providerPaymentId: `pk_${randomUUID()}`, amount: o.total })).kind).toBe("confirming");
    const before = await payments(o.orderId);
    await expect(start(o.p, o.orderId)).rejects.toMatchObject({ code: "PAYMENT_IN_PROGRESS" });
    expect(await payments(o.orderId)).toEqual(before);
  });

  it("PS-07 Tx1 accepts the started attempt with the checkout values (orderId = ref, server amount, provider)", async () => {
    const o = await pending(3);
    const a = await start(o.p, o.orderId);
    const r = await enterConfirm(fx.txDeps(), { provider: "MOCK", merchantPaymentRef: a.body.checkout.orderId, providerPaymentId: `pk_${randomUUID()}`, amount: BigInt(a.body.checkout.amount.value) });
    expect(r).toMatchObject({ kind: "confirming", paymentId: a.body.paymentId });
  });

  it("PS-08 D1 boundary on the DB clock: 89 s → 422 HOLD_TIME_INSUFFICIENT (nothing written); 91 s → started", async () => {
    const o = await pending();
    await setRemaining(o.orderId, 89_000);
    await expect(start(o.p, o.orderId)).rejects.toMatchObject({ code: "HOLD_TIME_INSUFFICIENT" });
    expect(await payments(o.orderId)).toHaveLength(0);
    await setRemaining(o.orderId, 91_000);
    expect((await start(o.p, o.orderId)).status).toBe(201);
  });

  it("PS-09 an expired hold → 422 HOLD_EXPIRED; a canceled order → 409 INVALID_STATE_TRANSITION", async () => {
    const o = await pending();
    await fx.makeDue(o.orderId);
    await expect(start(o.p, o.orderId)).rejects.toMatchObject({ code: "HOLD_EXPIRED" });
    const c = await pending();
    await cancelOrder(fx.txDeps(), c.orderId, { tokenHash: sha256Hex(c.p.token), bindingHash: sha256Hex(c.p.binding) });
    await expect(start(c.p, c.orderId)).rejects.toMatchObject({ code: "INVALID_STATE_TRANSITION" });
  });

  it("PS-10 order access: another person's order → 404; a LOOKUP session → 403; an expired session / other browser → 401", async () => {
    const o = await pending();
    const other = await fx.person();
    await expect(start(other, o.orderId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(start(o.p, randomUUID())).rejects.toMatchObject({ code: "NOT_FOUND" });
    const lookup = await lookupSessionFor(o.p.subjectId);
    await expect(start(lookup, o.orderId)).rejects.toMatchObject({ code: "SESSION_PURPOSE_MISMATCH" });
    await expect(start({ ...o.p, binding: lookup.binding }, o.orderId)).rejects.toMatchObject({ code: "BROWSER_BINDING_MISMATCH" });
    await fx.q(`UPDATE identity_sessions SET expires_at = now() - interval '1 second' WHERE id = $1`, [o.p.sessionId]);
    await expect(start(o.p, o.orderId)).rejects.toMatchObject({ code: "IDENTITY_SESSION_REQUIRED" });
    expect(await payments(o.orderId)).toHaveLength(0);
  });

  it("PS-11 a method that is not offered → 422 PAYMENT_METHOD_UNAVAILABLE (D-012), the other method still works", async () => {
    const o = await pending();
    const cardOnly: PaymentMethodConfig = { ...DEV_PAYMENT_METHOD_CONFIG, easyPay: null, allowList: { ...DEV_PAYMENT_METHOD_CONFIG.allowList, easyPayProviders: [] } };
    await expect(start(o.p, o.orderId, "EASY_PAY", randomUUID(), deps(cardOnly))).rejects.toMatchObject({ code: "PAYMENT_METHOD_UNAVAILABLE" });
    expect((await start(o.p, o.orderId, "CARD", randomUUID(), deps(cardOnly))).status).toBe(201);
  });

  it("PS-12 Step 5 unchanged: cancel cancels the READY attempt; the expiry job expires an order whose attempt is READY", async () => {
    const c = await pending();
    await start(c.p, c.orderId);
    expect((await cancelOrder(fx.txDeps(), c.orderId, { tokenHash: sha256Hex(c.p.token), bindingHash: sha256Hex(c.p.binding) })).status).toBe("CANCELED");
    expect((await payments(c.orderId)).map((r) => r.status)).toEqual(["CANCELED"]);
    const e = await pending();
    await start(e.p, e.orderId);
    await fx.makeDue(e.orderId);
    await runExpiryBatch(fx.txDeps(), 500);
    expect((await fx.state(e.orderId)).status).toBe("EXPIRED");
    expect((await payments(e.orderId)).map((r) => r.status)).toEqual(["CANCELED"]);
  });

  it("PS-13 a replayed answer of a replaced attempt points to a CANCELED attempt: Tx1 refuses it (PAYMENT_NOT_READY) — nothing can be charged", async () => {
    const o = await pending();
    const key = randomUUID();
    const a = await start(o.p, o.orderId, "CARD", key);
    await start(o.p, o.orderId);
    const replay = await start(o.p, o.orderId, "CARD", key);
    expect(replay).toMatchObject({ replayed: true, body: a.body });
    expect(await enterConfirm(fx.txDeps(), { provider: "MOCK", merchantPaymentRef: a.body.checkout.orderId, providerPaymentId: `pk_${randomUUID()}`, amount: o.total })).toMatchObject({
      kind: "refused",
      reason: "PAYMENT_NOT_READY",
    });
  });

  it("PS-14 malformed order id → 400 before any database work", async () => {
    const o = await pending();
    await expect(start(o.p, "not-a-uuid")).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });
});

describe("POST /api/v1/orders/{orderId}/payments (HTTP layer)", () => {
  const csrfKey = randomBytes(32).toString("base64url");
  const security = loadSecurityConfig({ NAZIR_APP_ORIGIN: ORIGIN, NAZIR_CSRF_KEYS: `v1:${csrfKey}`, NAZIR_CSRF_KEY_CURRENT: "v1" }, "test");
  const routeDeps = { security: () => security, start: () => deps() };
  const call = (orderId: string, o: { binding?: string | null; token?: string | null; csrf?: string | null; origin?: string; key?: string | null; body?: string } = {}) => {
    const h = new Headers({ "content-type": "application/json", origin: o.origin ?? ORIGIN });
    const cookies = [o.binding ? `${BINDING_COOKIE}=${o.binding}` : null, o.token ? `${IDENTITY_SESSION_COOKIE}=${o.token}` : null].filter(Boolean).join("; ");
    if (cookies) h.set("cookie", cookies);
    if (o.csrf) h.set("x-csrf-token", o.csrf);
    if (o.key !== null) h.set("idempotency-key", o.key ?? randomUUID());
    return handleStartPayment(new Request(`${ORIGIN}/api/v1/orders/${orderId}/payments`, { method: "POST", headers: h, body: o.body ?? '{"methodType":"CARD"}' }), { orderId }, routeDeps);
  };
  const code = async (r: Response) => ((await r.json()) as { error?: { code: string } }).error?.code;

  it("PS-API-01 checks run in order before any write: binding 401 → CSRF 403 → session 401 → Idempotency-Key 400 → body 400/422; no-store", async () => {
    const o = await pending();
    const csrf = issueCsrfToken(security.csrfKeys, o.p.binding);
    let r = await call(o.orderId, { binding: null, token: o.p.token, csrf });
    expect([r.status, await code(r)]).toEqual([401, "BROWSER_BINDING_REQUIRED"]);
    r = await call(o.orderId, { binding: o.p.binding, token: o.p.token, csrf: "forged" });
    expect([r.status, await code(r)]).toEqual([403, "CSRF_REJECTED"]);
    r = await call(o.orderId, { binding: o.p.binding, token: o.p.token, csrf, origin: "https://evil.example" });
    expect([r.status, await code(r)]).toEqual([403, "CSRF_REJECTED"]);
    r = await call(o.orderId, { binding: o.p.binding, token: null, csrf });
    expect([r.status, await code(r)]).toEqual([401, "IDENTITY_SESSION_REQUIRED"]);
    r = await call(o.orderId, { binding: o.p.binding, token: o.p.token, csrf, key: null });
    expect([r.status, await code(r)]).toEqual([400, "IDEMPOTENCY_KEY_INVALID"]);
    r = await call(o.orderId, { binding: o.p.binding, token: o.p.token, csrf, body: '{"methodType":"CARD","amount":1}' });
    expect([r.status, await code(r)]).toEqual([400, "VALIDATION_FAILED"]);
    r = await call(o.orderId, { binding: o.p.binding, token: o.p.token, csrf, body: '{"methodType":"VBANK"}' });
    expect([r.status, await code(r)]).toEqual([422, "PAYMENT_METHOD_NOT_ALLOWED"]);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(await payments(o.orderId)).toHaveLength(0);
  });

  it("PS-API-02 a valid request → 201 checkout body; same key → the same body", async () => {
    const o = await pending();
    const csrf = issueCsrfToken(security.csrfKeys, o.p.binding);
    const key = randomUUID();
    const a = await call(o.orderId, { binding: o.p.binding, token: o.p.token, csrf, key });
    expect(a.status).toBe(201);
    expect(a.headers.get("cache-control")).toBe("no-store");
    const body = await a.json();
    expect(body.checkout).toMatchObject({ customerKey: "ANONYMOUS" });
    expect(body.checkout.successUrl).toMatch(new RegExp(`^${ORIGIN}/payments/return/mock/success\\?rn=`));
    const b = await call(o.orderId, { binding: o.p.binding, token: o.p.token, csrf, key });
    expect(await b.json()).toEqual(body);
  });
});
