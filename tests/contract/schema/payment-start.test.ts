/**
 * SP-01~SP-16 (Step 6 unit 4, API §4.6, DECISIONS Q-011) — payment start against a REAL PostgreSQL 16 through the
 * HTTP handler and the Step 5 booking runner: authorization before any write, the DB-time 90 s rule (no extension,
 * decided after the locks), server amount only, idempotency, one READY attempt per order under concurrent starts,
 * races with cancellation / expiry / confirm entry, atomic rollback, the read-only checkout model and the neutral
 * return hand-off. No provider is called anywhere.
 */
import { paymentStartRateLimit } from "./helpers/fixtures";
import { randomBytes, randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { PrismaClient } from "../../../src/generated/prisma/client";
import { cancelOrder, expireOrder } from "../../../src/server/booking/order-lifecycle";
import type { PaymentMethodsConfig } from "../../../src/server/config/runtime-config";
import { loadDbPoolConfig } from "../../../src/server/config/db-pool-config";
import { buildPgPoolConfig } from "../../../src/server/db/pg-adapter";
import { BINDING_COOKIE, IDENTITY_SESSION_COOKIE } from "../../../src/server/lib/cookies";
import { sha256Hex } from "../../../src/server/lib/crypto/hmac";
import { issueCsrfToken } from "../../../src/server/lib/csrf";
import { loadSecurityConfig } from "../../../src/server/lib/secrets";
import { loadLiveCheckout } from "../../../src/server/payments/live-checkout";
import { handleTossReturn } from "../../../src/server/payments/return-route";
import type { StartPaymentDeps } from "../../../src/server/payments/start-payment";
import { handleStartPayment } from "../../../src/server/payments/start-payment-route";
import { enterConfirm } from "../../../src/server/payments/tx1";
import { bookingFixtures, type BookingPerson, type BookingWorld } from "./helpers/booking";
import { cloneTestDb, destroyTestDb, resolveTestServer, type TestDb } from "./helpers/pg";

const server = resolveTestServer();
const ORIGIN = "http://localhost:3000";
const security = loadSecurityConfig({ NAZIR_APP_ORIGIN: ORIGIN, NAZIR_CSRF_KEYS: `v1:${randomBytes(32).toString("base64url")}`, NAZIR_CSRF_KEY_CURRENT: "v1" }, "test");
const CLIENT_KEY = "test_gck_fixture_only_not_a_real_key";
const ALL: PaymentMethodsConfig = { enabled: ["CARD", "TOSSPAY", "NAVERPAY"], cardCompanies: ["SHINHAN"] };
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
const quiet = () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
};
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const payDeps = (o: Partial<StartPaymentDeps> = {}): StartPaymentDeps => ({
  tx: fx.txDeps(),
  provider: "toss",
  clientKey: CLIENT_KEY,
  variantKey: null,
  methods: ALL,
  rateLimit: paymentStartRateLimit,
  appOrigin: ORIGIN,
  ...o,
});

function startReq(
  p: BookingPerson | null,
  orderId: string,
  o: { body?: unknown; raw?: string; key?: string | null; origin?: string; csrf?: string | null; deps?: StartPaymentDeps; contentType?: string } = {},
) {
  const h = new Headers();
  if (p) h.set("cookie", `${BINDING_COOKIE}=${p.binding}; ${IDENTITY_SESSION_COOKIE}=${p.token}`);
  h.set("origin", o.origin ?? ORIGIN);
  const csrf = o.csrf === undefined ? (p ? issueCsrfToken(security.csrfKeys, p.binding) : null) : o.csrf;
  if (csrf) h.set("x-csrf-token", csrf);
  h.set("content-type", o.contentType ?? "application/json");
  const key = o.key === undefined ? randomUUID() : o.key;
  if (key) h.set("idempotency-key", key);
  const body = o.raw ?? JSON.stringify(o.body ?? { methodType: "CARD" });
  return handleStartPayment(new Request(`${ORIGIN}/api/v1/orders/${orderId}/payments`, { method: "POST", headers: h, body }), { orderId }, {
    security: () => security,
    payment: () => o.deps ?? payDeps(),
  });
}
const http = async (r: Promise<Response>) => {
  const res = await r;
  const body = await res.json();
  return { status: res.status, body, code: body?.error?.code as string | undefined };
};

interface Pending {
  w: BookingWorld;
  p: BookingPerson;
  orderId: string;
  total: number;
  seats: string[];
}
async function pending(seats = 2): Promise<Pending> {
  const w = await fx.world();
  const p = await fx.person();
  const r = await fx.createFor(p, w, w.seats.slice(0, seats));
  return { w, p, orderId: r.body.orderId as string, total: r.body.totalAmount as number, seats: w.seats.slice(0, seats) };
}
/** Sets the hold deadline to DB now + ms (the hold is never extended by the code under test; only the test moves it). */
const holdIn = (orderId: string, ms: number) => fx.q(`UPDATE orders SET hold_expires_at = clock_timestamp() + $2::int * interval '1 millisecond' WHERE id = $1`, [orderId, ms]);

async function snapshot(orderId: string) {
  const [o] = await fx.q(
    `SELECT o.status, o.hold_expires_at, o.total_amount::text AS total,
            (SELECT counted_seats FROM purchase_quotas q WHERE q.identity_subject_id = o.identity_subject_id AND q.show_session_id = o.show_session_id) AS counted,
            (SELECT json_agg(json_build_object('id', p.id, 'status', p.status, 'ref', p.merchant_payment_ref, 'req', p.requested_method_type, 'method', p.method_type,
                     'amount', p.requested_amount::text, 'checkout', p.checkout_expires_at, 'provider', p.provider) ORDER BY p.created_at, p.id)
               FROM payments p WHERE p.order_id = o.id) AS payments,
            (SELECT array_agg(l.coalesce || '>' || l.to_status ORDER BY l.created_at, l.to_status)
               FROM (SELECT coalesce(pl.from_status, '-'), pl.to_status, pl.created_at FROM payment_status_logs pl JOIN payments p ON p.id = pl.payment_id WHERE p.order_id = o.id) l) AS logs,
            (SELECT array_agg(h.status ORDER BY h.session_seat_id) FROM seat_holds h WHERE h.order_id = o.id) AS holds,
            (SELECT count(*)::int FROM idempotency_records r WHERE r.scope = 'POST /orders/' || o.id || '/payments') AS idem
       FROM orders o WHERE o.id = $1`,
    [orderId],
  );
  return o;
}

async function holdQuota(c: Pending) {
  const holder = await db.pool.connect();
  await holder.query("BEGIN");
  await holder.query(`SELECT 1 FROM purchase_quotas WHERE identity_subject_id = $1 AND show_session_id = $2 FOR UPDATE`, [c.p.subjectId, c.w.sessionId]);
  return {
    release: async () => {
      await holder.query("ROLLBACK");
      holder.release();
    },
  };
}
async function untilWaiters(n: number): Promise<void> {
  for (let i = 0; i < 500; i++) {
    const [r] = await fx.q<{ n: number }>(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`);
    if (r.n >= n) return;
    await pause(10);
  }
  throw new Error(`expected ${n} lock waiters`);
}
async function withFailingInsert<T>(table: string, body: () => Promise<T>): Promise<T> {
  const fn = `sp_test_fail_${randomUUID().replace(/-/g, "")}`;
  await fx.q(`CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected failure'; END; $$`);
  await fx.q(`CREATE TRIGGER ${fn} BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION ${fn}()`);
  try {
    return await body();
  } finally {
    await fx.q(`DROP TRIGGER ${fn} ON ${table}`);
    await fx.q(`DROP FUNCTION ${fn}()`);
  }
}

describe("payment start — happy path and response contract", () => {
  it("SP-01 creates ONE READY attempt for the DB total with the window's method; response holds public values only", async () => {
    const c = await pending(2);
    const r = await http(startReq(c.p, c.orderId, { body: { methodType: "EASY_PAY", easyPayProvider: "NAVERPAY" } }));
    expect(r.status).toBe(201);
    const s = await snapshot(c.orderId);
    expect(s.payments).toHaveLength(1);
    const pay = s.payments[0];
    expect(pay).toMatchObject({ status: "READY", req: "EASY_PAY", method: "EASY_PAY", amount: String(c.total), provider: "TOSS" });
    expect(new Date(pay.checkout).getTime()).toBe(new Date(s.hold_expires_at).getTime());
    expect(s.logs).toEqual(["->READY"]);
    expect(s.holds).toEqual(["ACTIVE", "ACTIVE"]);
    expect(r.body).toMatchObject({
      paymentId: pay.id,
      orderId: c.orderId,
      status: "READY",
      checkout: {
        provider: "TOSS",
        clientKey: CLIENT_KEY,
        customerKey: "ANONYMOUS",
        orderId: pay.ref,
        orderName: "t 2매",
        amount: { currency: "KRW", value: c.total },
        successUrl: expect.stringMatching(/\?rn=[A-Za-z0-9_-]{43}$/),
        failUrl: expect.stringMatching(/\?rn=[A-Za-z0-9_-]{43}$/),
        variantKey: null,
      },
      checkoutExpiresAt: new Date(s.hold_expires_at).toISOString(),
      holdExpiresAt: new Date(s.hold_expires_at).toISOString(),
    });
    const success = new URL(r.body.checkout.successUrl);
    const fail = new URL(r.body.checkout.failUrl);
    expect(success.pathname).toBe("/api/v1/payments/return/toss/success");
    expect(fail.pathname).toBe("/api/v1/payments/return/toss/fail");
    expect(success.searchParams.get("rn")).toBe(fail.searchParams.get("rn"));
    expect(Date.parse(r.body.serverNow)).toBeLessThan(Date.parse(r.body.holdExpiresAt));
    expect(JSON.stringify(r.body)).not.toMatch(/gsk|secret|nonce/i);
    expect(pay.ref).toMatch(/^nzp_[A-Za-z0-9_-]{24}$/);
  });

  it("SP-02 refusals before the database: binding 401, CSRF 403, session 401, orderId 400, key 400, body 400, method 422 — nothing written", async () => {
    const c = await pending(1);
    const before = await snapshot(c.orderId);
    const anon = { ...c.p, binding: "" } as BookingPerson;
    expect((await http(startReq(null, c.orderId))).code).toBe("BROWSER_BINDING_REQUIRED");
    expect((await http(startReq(anon, c.orderId))).status).toBe(401);
    expect((await http(startReq(c.p, c.orderId, { origin: "https://evil.example" }))).code).toBe("CSRF_REJECTED");
    expect((await http(startReq(c.p, c.orderId, { csrf: null }))).code).toBe("CSRF_REJECTED");
    expect((await http(startReq({ ...c.p, token: "x" }, c.orderId))).code).toBe("IDENTITY_SESSION_REQUIRED");
    expect((await http(startReq(c.p, "not-a-uuid"))).code).toBe("VALIDATION_FAILED");
    expect((await http(startReq(c.p, c.orderId, { key: null }))).code).toBe("IDEMPOTENCY_KEY_INVALID");
    expect((await http(startReq(c.p, c.orderId, { body: { methodType: "CARD", amount: 1 } }))).code).toBe("VALIDATION_FAILED");
    expect((await http(startReq(c.p, c.orderId, { raw: "{" }))).code).toBe("VALIDATION_FAILED");
    expect((await http(startReq(c.p, c.orderId, { contentType: "text/plain" }))).code).toBe("VALIDATION_FAILED");
    expect((await http(startReq(c.p, c.orderId, { raw: JSON.stringify({ methodType: "CARD", pad: "x".repeat(2000) }) }))).code).toBe("VALIDATION_FAILED");
    const bad = await http(startReq(c.p, c.orderId, { body: { methodType: "VIRTUAL_ACCOUNT" } }));
    expect([bad.status, bad.code]).toEqual([422, "PAYMENT_METHOD_NOT_ALLOWED"]);
    expect(await snapshot(c.orderId)).toEqual(before);
  });

  it("SP-03 another buyer's order 404, a LOOKUP session 403-class refusal, a copied session 401 — nothing written", async () => {
    const c = await pending(1);
    const other = await fx.person();
    const before = await snapshot(c.orderId);
    const r = await http(startReq(other, c.orderId));
    expect([r.status, r.code]).toEqual([404, "NOT_FOUND"]);
    expect((await http(startReq(c.p, randomUUID()))).code).toBe("NOT_FOUND");
    const copied = await http(startReq({ ...c.p, binding: randomBytes(32).toString("base64url") }, c.orderId));
    expect(copied.code).toBe("BROWSER_BINDING_MISMATCH");
    // the session and its verification carry the purpose together (composite FK): change both in one statement
    await fx.q(
      `WITH s AS (UPDATE identity_sessions SET purpose = 'LOOKUP' WHERE id = $1 RETURNING identity_verification_id)
       UPDATE identity_verifications v SET purpose = 'LOOKUP' FROM s WHERE v.id = s.identity_verification_id`,
      [c.p.sessionId],
    );
    expect((await http(startReq(c.p, c.orderId))).code).toBe("SESSION_PURPOSE_MISMATCH");
    expect(await snapshot(c.orderId)).toEqual(before);
  });
});

describe("Q-011 — at least 90 s of hold left, by DB time, never extended", () => {
  it("SP-04 89 s refused (422 HOLD_TIME_INSUFFICIENT, hold unchanged), 91 s allowed (hold unchanged)", async () => {
    const c = await pending(1);
    await holdIn(c.orderId, 89_000);
    const before = await snapshot(c.orderId);
    const r = await http(startReq(c.p, c.orderId));
    expect([r.status, r.code]).toEqual([422, "HOLD_TIME_INSUFFICIENT"]);
    expect(await snapshot(c.orderId)).toEqual(before);

    await holdIn(c.orderId, 91_000);
    const hold = (await snapshot(c.orderId)).hold_expires_at;
    const ok = await http(startReq(c.p, c.orderId));
    expect(ok.status).toBe(201);
    const after = await snapshot(c.orderId);
    expect(after.hold_expires_at).toEqual(hold);
    expect(ok.body.holdExpiresAt).toBe(new Date(hold).toISOString());
  });

  it("SP-05 a hold past its deadline (order still PENDING) and an EXPIRED order are HOLD_EXPIRED — nothing written", async () => {
    const c = await pending(1);
    await fx.makeDue(c.orderId, 1000);
    const before = await snapshot(c.orderId);
    expect((await http(startReq(c.p, c.orderId))).code).toBe("HOLD_EXPIRED");
    expect(await snapshot(c.orderId)).toEqual(before);
    const d = await pending(1);
    await fx.makeDue(d.orderId, 1000);
    await expireOrder(fx.txDeps(), d.orderId);
    expect((await snapshot(d.orderId)).status).toBe("EXPIRED");
    const r = await http(startReq(d.p, d.orderId));
    expect([r.status, r.code]).toEqual([422, "HOLD_EXPIRED"]);
    expect((await snapshot(d.orderId)).payments).toBeNull();
  });

  it("SP-06 the 90 s rule is judged at the decision instant AFTER the locks: 91 s left, 2.5 s lock wait → refused", async () => {
    const c = await pending(1);
    await holdIn(c.orderId, 91_000);
    const h = await holdQuota(c);
    const p = http(startReq(c.p, c.orderId));
    await untilWaiters(1);
    await pause(2500);
    await h.release();
    const r = await p;
    expect([r.status, r.code]).toEqual([422, "HOLD_TIME_INSUFFICIENT"]);
    expect((await snapshot(c.orderId)).payments).toBeNull();
  });
});

describe("state checks", () => {
  it("SP-07 a CONFIRMING attempt / a confirm-protected order is PAYMENT_IN_PROGRESS; no second attempt", async () => {
    const c = await pending(1);
    const first = await http(startReq(c.p, c.orderId, { deps: payDeps({ provider: "mock", clientKey: null }) }));
    expect(first.status).toBe(201);
    expect(first.body.checkout).toMatchObject({ provider: "MOCK", clientKey: null });
    const t1 = await enterConfirm(fx.txDeps(), { provider: "MOCK", merchantPaymentRef: first.body.checkout.orderId, providerPaymentId: `pk_${randomUUID()}`, amount: BigInt(c.total) });
    expect(t1.kind).toBe("confirming");
    const before = await snapshot(c.orderId);
    const r = await http(startReq(c.p, c.orderId));
    expect([r.status, r.code]).toEqual([409, "PAYMENT_IN_PROGRESS"]);
    expect(await snapshot(c.orderId)).toEqual(before);
  });

  it("SP-08 CANCELED order → INVALID_STATE_TRANSITION; sales closed → SALES_NOT_OPEN; nothing written", async () => {
    const c = await pending(1);
    await cancelOrder(fx.txDeps(), c.orderId, { tokenHash: sha256Hex(c.p.token), bindingHash: sha256Hex(c.p.binding) });
    expect((await http(startReq(c.p, c.orderId))).code).toBe("INVALID_STATE_TRANSITION");
    const d = await pending(1);
    await fx.q(`UPDATE show_sessions SET sales_status = 'CLOSED' WHERE id = $1`, [d.w.sessionId]);
    const before = await snapshot(d.orderId);
    const r = await http(startReq(d.p, d.orderId));
    expect([r.status, r.code]).toEqual([422, "SALES_NOT_OPEN"]);
    expect(await snapshot(d.orderId)).toEqual(before);
  });

  it("SP-09 method off in server config → 422 PAYMENT_METHOD_UNAVAILABLE; Toss without client key → 503; nothing written", async () => {
    const c = await pending(1);
    const before = await snapshot(c.orderId);
    const off = await http(startReq(c.p, c.orderId, { body: { methodType: "EASY_PAY", easyPayProvider: "TOSSPAY" }, deps: payDeps({ methods: { enabled: ["CARD"], cardCompanies: ["SHINHAN"] } }) }));
    expect([off.status, off.code]).toEqual([422, "PAYMENT_METHOD_UNAVAILABLE"]);
    const nokey = await http(startReq(c.p, c.orderId, { deps: payDeps({ clientKey: null }) }));
    expect([nokey.status, nokey.code]).toEqual([503, "PROVIDER_UNAVAILABLE"]);
    expect(await snapshot(c.orderId)).toEqual(before);
  });
});

describe("idempotency and duplicates", () => {
  it("SP-10 same key + same body replays the same answer (one attempt); same key + other body is IDEMPOTENCY_KEY_REUSED", async () => {
    const c = await pending(1);
    const key = randomUUID();
    const a = await http(startReq(c.p, c.orderId, { key }));
    const b = await http(startReq(c.p, c.orderId, { key }));
    expect(a.status).toBe(201);
    expect(b).toEqual(a);
    expect((await snapshot(c.orderId)).payments).toHaveLength(1);
    const reused = await http(startReq(c.p, c.orderId, { key, body: { methodType: "EASY_PAY", easyPayProvider: "TOSSPAY" } }));
    expect(reused.code).toBe("IDEMPOTENCY_KEY_REUSED");
    expect((await snapshot(c.orderId)).payments).toHaveLength(1);
  });

  it("SP-11 a new key replaces the READY attempt (old → CANCELED, logged); at most one READY", async () => {
    const c = await pending(1);
    const a = await http(startReq(c.p, c.orderId));
    const b = await http(startReq(c.p, c.orderId, { body: { methodType: "EASY_PAY", easyPayProvider: "TOSSPAY" } }));
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(b.body.checkout.orderId).not.toBe(a.body.checkout.orderId);
    const s = await snapshot(c.orderId);
    expect(s.payments.map((p: Row) => [p.id, p.status])).toEqual([
      [a.body.paymentId, "CANCELED"],
      [b.body.paymentId, "READY"],
    ]);
    expect(s.logs).toEqual(["->READY", "READY>CANCELED", "->READY"]);
  });

  it("SP-12 8 concurrent starts with different keys (separate connections): six 201s and two 429s, exactly one READY", async () => {
    const c = await pending(1);
    const h = await holdQuota(c);
    const all = Array.from({ length: 8 }, () => http(startReq(c.p, c.orderId)));
    await untilWaiters(8);
    await h.release();
    const rs = await Promise.all(all);
    expect(rs.map((r) => r.status).sort()).toEqual([201, 201, 201, 201, 201, 201, 429, 429]);
    const s = await snapshot(c.orderId);
    expect(s.payments).toHaveLength(6);
    expect(s.payments.filter((p: Row) => p.status === "READY")).toHaveLength(1);
    expect(s.payments.filter((p: Row) => p.status === "CANCELED")).toHaveLength(5);
    expect(new Set(rs.filter((r) => r.status === 201).map((r) => r.body.paymentId)).size).toBe(6);
    expect(s.counted).toBe(1);
  });

  it("SP-13 8 concurrent starts with the SAME key: one attempt; the others replay it or are told the request is in progress", async () => {
    quiet();
    const c = await pending(1);
    const key = randomUUID();
    const rs = await Promise.all(Array.from({ length: 8 }, () => http(startReq(c.p, c.orderId, { key }))));
    const ok = rs.filter((r) => r.status === 201);
    expect(ok.length).toBeGreaterThanOrEqual(1);
    expect(new Set(ok.map((r) => r.body.paymentId)).size).toBe(1);
    for (const r of rs.filter((x) => x.status !== 201)) expect(r.code).toBe("REQUEST_IN_PROGRESS");
    expect((await snapshot(c.orderId)).payments).toHaveLength(1);
  });
});

describe("races and atomicity", () => {
  it("SP-14 start vs cancel and start vs expiry: never a READY attempt on a closed order", async () => {
    for (let i = 0; i < 3; i++) {
      const c = await pending(1);
      const h = await holdQuota(c);
      const s = http(startReq(c.p, c.orderId));
      const x = cancelOrder(fx.txDeps(), c.orderId, { tokenHash: sha256Hex(c.p.token), bindingHash: sha256Hex(c.p.binding) }).catch((e) => e);
      await untilWaiters(2);
      await h.release();
      const [rs] = await Promise.all([s, x]);
      const snap = await snapshot(c.orderId);
      // cancel always wins the order (a READY attempt is not confirm-started); either start ran first and its attempt
      // was canceled with the order, or it ran second and was refused.
      expect(snap.status).toBe("CANCELED");
      expect((snap.payments ?? []).filter((p: Row) => p.status === "READY")).toHaveLength(0);
      if (rs.status === 201) expect(snap.payments.map((p: Row) => p.status)).toEqual(["CANCELED"]);
      else expect([rs.status, rs.code, snap.payments]).toEqual([409, "INVALID_STATE_TRANSITION", null]);
    }
    const d = await pending(1);
    await holdIn(d.orderId, 91_000);
    const h = await holdQuota(d);
    const s = http(startReq(d.p, d.orderId));
    await untilWaiters(1);
    await fx.makeDue(d.orderId, 1);
    await h.release();
    const r = await s;
    expect(r.code).toBe("HOLD_EXPIRED");
    expect((await snapshot(d.orderId)).payments).toBeNull();
  });

  it("SP-15 a failure after the writes rolls everything back (old READY stays READY, no new attempt, no idempotency result)", async () => {
    quiet();
    const c = await pending(1);
    const a = await http(startReq(c.p, c.orderId));
    const before = await snapshot(c.orderId);
    const r = await withFailingInsert("payment_status_logs", () => http(startReq(c.p, c.orderId)));
    expect(r.status).toBe(500);
    expect(await snapshot(c.orderId)).toEqual(before);
    expect(before.payments.map((p: Row) => p.status)).toEqual(["READY"]);
    expect(before.payments[0].id).toBe(a.body.paymentId);
  });
});

describe("checkout read model and return hand-off", () => {
  it("SP-16 owner sees server values (DB total, window amount, no secret, no write); others / no session see nothing; return route maps ref → order", async () => {
    const c = await pending(2);
    const deps = { tx: fx.txDeps(), provider: "toss" as const, clientKey: CLIENT_KEY, variantKey: "DEFAULT", methods: ALL };
    const [u0] = await fx.q(`SELECT last_used_at FROM identity_sessions WHERE id = $1`, [c.p.sessionId]);
    const r = await loadLiveCheckout(deps, { orderId: c.orderId, sessionTokenHash: sha256Hex(c.p.token), bindingHash: sha256Hex(c.p.binding) });
    expect(r.kind).toBe("live");
    if (r.kind !== "live") return;
    expect(r.order).toMatchObject({ orderId: c.orderId, status: "PENDING", totalAmount: c.total, latestPayment: null });
    expect(r.order.items.map((i) => i.label)).toEqual(expect.arrayContaining([expect.stringMatching(/^R A열 \d번$/)]));
    expect(r.window).toEqual({ provider: "TOSS", clientKey: CLIENT_KEY, variantKey: "DEFAULT", orderName: "t 2매", amount: { currency: "KRW", value: c.total } });
    expect(r.minHoldRemainingMs).toBe(90_000);
    expect(JSON.stringify(r)).not.toMatch(/gsk|secret/i);
    const [u1] = await fx.q(`SELECT last_used_at FROM identity_sessions WHERE id = $1`, [c.p.sessionId]);
    expect(u1).toEqual(u0);
    const other = await fx.person();
    expect((await loadLiveCheckout(deps, { orderId: c.orderId, sessionTokenHash: sha256Hex(other.token), bindingHash: sha256Hex(other.binding) })).kind).toBe("not-found");
    expect((await loadLiveCheckout(deps, { orderId: c.orderId, sessionTokenHash: null, bindingHash: null })).kind).toBe("session-required");
    expect((await loadLiveCheckout(deps, { orderId: c.orderId, sessionTokenHash: sha256Hex(c.p.token), bindingHash: sha256Hex("x") })).kind).toBe("session-required");
    expect((await loadLiveCheckout({ ...deps, provider: "mock", clientKey: null }, { orderId: c.orderId, sessionTokenHash: sha256Hex(c.p.token), bindingHash: sha256Hex(c.p.binding) })).kind === "live").toBe(true);

    const st = await http(startReq(c.p, c.orderId));
    const before = await snapshot(c.orderId);
    const ret = await handleTossReturn(
      new Request(`${ORIGIN}/api/v1/payments/return/toss/success?paymentType=NORMAL&orderId=${st.body.checkout.orderId}&paymentKey=pk_x&amount=${c.total}`),
      { result: "success" },
      { appOrigin: () => ORIGIN, tx: () => fx.txDeps(), flow: () => null },
    );
    expect(ret.status).toBe(303);
    expect(ret.headers.get("location")).toBe(`${ORIGIN}/booking/orders/${c.orderId}/result?return=success`);
    expect(await snapshot(c.orderId)).toEqual(before);
  });
});
