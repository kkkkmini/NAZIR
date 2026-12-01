/**
 * PR-01~ (Step 6 1차-B) — PG return routes, confirm wiring and the payment status API against a REAL PostgreSQL, with
 * the Mock provider (Mock E2E: create order → start payment → simulated payment window → success / fail return → status).
 * No real PG is called.
 */
import { createHash, randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { PrismaClient } from "../../../src/generated/prisma/client";
import { idempotencyKeyHash } from "../../../src/server/booking/idempotency";
import { loadDbPoolConfig } from "../../../src/server/config/db-pool-config";
import { buildPgPoolConfig } from "../../../src/server/db/pg-adapter";
import { BINDING_COOKIE, IDENTITY_SESSION_COOKIE } from "../../../src/server/lib/cookies";
import { FixedClock } from "../../../src/server/lib/clock";
import { sha256Hex } from "../../../src/server/lib/crypto/hmac";
import { DEV_PAYMENT_METHOD_CONFIG } from "../../../src/server/payments/method-config";
import { MOCK_MERCHANT_ID, MockPaymentProvider } from "../../../src/server/payments/providers/mock";
import type { PaymentProvider } from "../../../src/server/payments/providers/types";
import { confirmIdempotencyKey, type ReturnFlowDeps } from "../../../src/server/payments/return-flow";
import { handlePaymentReturn, type ReturnRouteDeps } from "../../../src/server/payments/return-route";
import { handleMockCheckout, type MockCheckoutDeps } from "../../../src/server/payments/mock-checkout";
import { startPayment } from "../../../src/server/payments/start-payment";
import { handlePaymentStatus } from "../../../src/server/payments/status-route";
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
const clock = new FixedClock("2026-12-01T03:00:00Z");
/** ONE Mock for the file: its PG transaction ids are counters, and payments_provider_pg_txn_uq spans the whole DB. */
const sharedMock = new MockPaymentProvider("test", clock);

beforeEach(() => {
  sharedMock.control.confirmCalls = 0;
  expect(sharedMock.control.pendingFaults()).toBe(0);
});

function world(provider: PaymentProvider = sharedMock, mids = [MOCK_MERCHANT_ID]) {
  const flow: ReturnFlowDeps = { tx: fx.txDeps(), provider, policy: { expectedMerchantIds: mids } };
  const routes: ReturnRouteDeps = { appOrigin: () => ORIGIN, provider: () => "MOCK", flow: () => flow };
  return { provider, flow, routes };
}

async function started(seats = 1, method: "CARD" | "EASY_PAY" = "CARD") {
  const w = await fx.world();
  const p = await fx.person();
  const r = await fx.createFor(p, w, w.seats.slice(0, seats));
  const orderId = r.body.orderId as string;
  const s = await startPayment(
    { tx: fx.txDeps(), methods: DEV_PAYMENT_METHOD_CONFIG, provider: "MOCK", clientKey: "mock_client_key", appOrigin: ORIGIN, orderName: (n) => `테스트 ${n}매`, rateLimit: fx.orderDeps().rateLimit },
    { orderId, method, sessionTokenHash: sha256Hex(p.token), bindingHash: sha256Hex(p.binding), idempotencyKeyHash: idempotencyKeyHash(randomUUID()) },
  );
  return { p, orderId, paymentId: s.body.paymentId, ref: s.body.checkout.orderId, amount: s.body.checkout.amount.value, checkout: s.body.checkout };
}

const CARD = { methodType: "CARD" as const, methodRaw: "카드", cardCompany: "SHINHAN" };
async function authorize(mock: MockPaymentProvider, o: { ref: string; amount: number }, key = `mock_pk_${randomUUID()}`, method: Parameters<MockPaymentProvider["control"]["authorize"]>[0]["method"] = CARD) {
  await mock.control.authorize({ providerPaymentId: key, merchantPaymentRef: o.ref, amount: BigInt(o.amount), method });
  return key;
}

const cookie = (p: BookingPerson, withSession = false) => `${BINDING_COOKIE}=${p.binding}${withSession ? `; ${IDENTITY_SESSION_COOKIE}=${p.token}` : ""}`;
function successReq(q: Record<string, string>, cookieHeader?: string, method = "GET") {
  const qs = new URLSearchParams(q).toString();
  return new Request(`${ORIGIN}/payments/return/mock/success?${qs}`, { method, headers: cookieHeader ? { cookie: cookieHeader } : {} });
}
const failReq = (q: Record<string, string>, cookieHeader?: string) =>
  new Request(`${ORIGIN}/payments/return/mock/fail?${new URLSearchParams(q).toString()}`, { headers: cookieHeader ? { cookie: cookieHeader } : {} });

const row = async (paymentId: string) =>
  (await fx.q<Record<string, any>>(`SELECT p.status, p.role, p.provider_payment_id, o.status AS order_status FROM payments p JOIN orders o ON o.id = p.order_id WHERE p.id = $1`, [paymentId]))[0]; // eslint-disable-line @typescript-eslint/no-explicit-any
const resultUrl = (o: { orderId: string; paymentId: string }) => `${ORIGIN}/booking/orders/${o.orderId}/result?paymentId=${o.paymentId}`;
const INVALID = `${ORIGIN}/booking?paymentReturn=invalid`;

describe("success return → Tx1 → confirm → Tx2 (Mock E2E)", () => {
  it("PR-01 approved card payment: 303 to the result page, order PAID, tickets issued, the PG approved once with the attempt's fixed key", async () => {
    const w = world();
    const mock = w.provider as MockPaymentProvider;
    const o = await started(2);
    expect(o.checkout.successUrl).toMatch(new RegExp(`^${ORIGIN}/payments/return/mock/success\\?rn=[A-Za-z0-9_-]{43}$`));
    const key = await authorize(mock, o);
    const spy = vi.spyOn(mock, "confirm");
    const res = await handlePaymentReturn(successReq({ paymentKey: key, orderId: o.ref, amount: String(o.amount) }, cookie(o.p)), "mock", "success", w.routes);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(resultUrl(o));
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("location")).not.toContain(key);
    expect(await row(o.paymentId)).toMatchObject({ status: "SUCCEEDED", role: "PRIMARY", provider_payment_id: key, order_status: "PAID" });
    expect((await fx.q(`SELECT count(*)::int AS n FROM tickets t JOIN order_items i ON i.id = t.order_item_id WHERE i.order_id = $1`, [o.orderId]))[0].n).toBe(2);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0]).toMatchObject({ idempotencyKey: confirmIdempotencyKey(o.paymentId), amount: BigInt(o.amount), merchantPaymentRef: o.ref });
    expect(mock.control.pgState(key)).toBe("DONE");
  });

  it("PR-02 no binding cookie (mobile app switch) → still processed (A-058)", async () => {
    const w = world();
    const o = await started();
    const key = await authorize(w.provider as MockPaymentProvider, o);
    const res = await handlePaymentReturn(successReq({ paymentKey: key, orderId: o.ref, amount: String(o.amount) }), "mock", "success", w.routes);
    expect(res.headers.get("location")).toBe(resultUrl(o));
    expect((await row(o.paymentId)).order_status).toBe("PAID");
  });

  it("PR-03 binding cookie of ANOTHER browser → refused before Tx1: nothing written, no confirm", async () => {
    const w = world();
    const mock = w.provider as MockPaymentProvider;
    const o = await started();
    const other = await fx.person();
    const key = await authorize(mock, o);
    const res = await handlePaymentReturn(successReq({ paymentKey: key, orderId: o.ref, amount: String(o.amount) }, cookie(other)), "mock", "success", w.routes);
    expect(res.headers.get("location")).toBe(INVALID);
    expect(await row(o.paymentId)).toMatchObject({ status: "READY", provider_payment_id: null, order_status: "PENDING" });
    expect(mock.control.confirmCalls).toBe(0);
  });

  it("PR-04 returned amount ≠ server amount (A-055) → refused before Tx1 (PG amount ≠ returned amount): nothing written, no confirm", async () => {
    const w = world();
    const mock = w.provider as MockPaymentProvider;
    const o = await started();
    const key = await authorize(mock, o);
    const res = await handlePaymentReturn(successReq({ paymentKey: key, orderId: o.ref, amount: String(o.amount - 1) }), "mock", "success", w.routes);
    expect(res.headers.get("location")).toBe(INVALID); // 2026-12-01: the pre-confirm lookup sees another amount
    expect(await row(o.paymentId)).toMatchObject({ status: "READY", order_status: "PENDING" });
    expect(mock.control.confirmCalls).toBe(0);
  });

  it("PR-05 malformed / missing / repeated parameters, unknown ref, wrong provider path → generic page, no DB write, no confirm", async () => {
    const w = world();
    const mock = w.provider as MockPaymentProvider;
    const o = await started();
    const key = await authorize(mock, o);
    const cases: [Request, string][] = [
      [successReq({ orderId: o.ref, amount: String(o.amount) }), "mock"],
      [successReq({ paymentKey: key, orderId: o.ref, amount: "1e3" }), "mock"],
      [successReq({ paymentKey: key, orderId: o.ref, amount: "-5" }), "mock"],
      [successReq({ paymentKey: key, orderId: "bad ref!", amount: String(o.amount) }), "mock"],
      [successReq({ paymentKey: key, orderId: `nzp_${"A".repeat(32)}`, amount: String(o.amount) }), "mock"],
      [new Request(`${ORIGIN}/payments/return/mock/success?paymentKey=${key}&orderId=${o.ref}&orderId=${o.ref}&amount=${o.amount}`), "mock"],
      [successReq({ paymentKey: key, orderId: o.ref, amount: String(o.amount) }), "toss"],
      [successReq({ paymentKey: key, orderId: o.ref, amount: String(o.amount) }), "evil"],
    ];
    for (const [req, seg] of cases) expect((await handlePaymentReturn(req, seg, "success", w.routes)).headers.get("location")).toBe(INVALID);
    expect(await row(o.paymentId)).toMatchObject({ status: "READY", order_status: "PENDING" });
    expect(mock.control.confirmCalls).toBe(0);
  });

  it("PR-06 declined → payment FAILED, order back to PENDING with the holds, a new attempt may start", async () => {
    const w = world();
    const mock = w.provider as MockPaymentProvider;
    const o = await started();
    const key = await authorize(mock, o);
    mock.control.queueConfirm({ kind: "decline", code: "REJECT_CARD_COMPANY" });
    const res = await handlePaymentReturn(successReq({ paymentKey: key, orderId: o.ref, amount: String(o.amount) }), "mock", "success", w.routes);
    expect(res.headers.get("location")).toBe(resultUrl(o));
    expect(await row(o.paymentId)).toMatchObject({ status: "FAILED", order_status: "PENDING" });
    expect((await fx.state(o.orderId)).holds).toEqual(["ACTIVE"]);
  });

  it.each([["transport_error"], ["timeout_unprocessed"], ["server_error"], ["processing"], ["rate_limited"], ["lost_response"]] as const)(
    "PR-07 indeterminate confirm (%s) → stays CONFIRMING (seats protected, never failed); a replayed return does not confirm again",
    async (fault) => {
      const w = world();
      const mock = w.provider as MockPaymentProvider;
      const o = await started();
      const key = await authorize(mock, o);
      mock.control.queueConfirm({ kind: fault });
      const q = { paymentKey: key, orderId: o.ref, amount: String(o.amount) };
      expect((await handlePaymentReturn(successReq(q), "mock", "success", w.routes)).headers.get("location")).toBe(resultUrl(o));
      expect(await row(o.paymentId)).toMatchObject({ status: "CONFIRMING", order_status: "PAYMENT_CONFIRMING" });
      expect((await fx.state(o.orderId)).holds).toEqual(["CONFIRMING"]);
      expect((await handlePaymentReturn(successReq(q), "mock", "success", w.routes)).headers.get("location")).toBe(resultUrl(o));
      expect(mock.control.confirmCalls).toBe(1);
    },
  );

  it("PR-08 two concurrent returns of the same payment → one Tx1 wins, the PG is confirmed exactly once, order PAID", async () => {
    const w = world();
    const mock = w.provider as MockPaymentProvider;
    const o = await started();
    const key = await authorize(mock, o);
    const q = { paymentKey: key, orderId: o.ref, amount: String(o.amount) };
    const rs = await Promise.all([1, 2, 3].map(() => handlePaymentReturn(successReq(q), "mock", "success", w.routes)));
    for (const r of rs) expect(r.headers.get("location")).toBe(resultUrl(o));
    expect(mock.control.confirmCalls).toBe(1);
    expect((await row(o.paymentId)).order_status).toBe("PAID");
  });

  it("PR-09 approval with a method outside the start-time snapshot (A-030) → never sold: REVIEW_REQUIRED + EXCESS", async () => {
    const w = world();
    const mock = w.provider as MockPaymentProvider;
    const o = await started();
    const key = await authorize(mock, o, undefined, { methodType: "DISALLOWED", methodRaw: "가상계좌" });
    await handlePaymentReturn(successReq({ paymentKey: key, orderId: o.ref, amount: String(o.amount) }), "mock", "success", w.routes);
    expect(await row(o.paymentId)).toMatchObject({ status: "SUCCEEDED", role: "EXCESS", order_status: "REVIEW_REQUIRED" });
    expect((await fx.q(`SELECT count(*)::int AS n FROM tickets t JOIN order_items i ON i.id = t.order_item_id WHERE i.order_id = $1`, [o.orderId]))[0].n).toBe(0);
  });

  it("PR-10 MID allowlist does not contain the PG's mId (H2) → refused already by the pre-confirm check: nothing written, no confirm", async () => {
    const w = world(undefined, ["some_other_mid"]);
    const o = await started();
    const key = await authorize(w.provider as MockPaymentProvider, o);
    await handlePaymentReturn(successReq({ paymentKey: key, orderId: o.ref, amount: String(o.amount) }), "mock", "success", w.routes);
    expect(await row(o.paymentId)).toMatchObject({ status: "READY", order_status: "PENDING" });
  });

  it("PR-11 the provider throws after Tx1 → stays CONFIRMING (protected), result page, no failure", async () => {
    const bad: PaymentProvider = { name: "MOCK", confirm: async () => { throw new Error("boom"); }, getPaymentByKey: async () => { throw new Error("lookup down"); } };
    const w = world(bad); // a failing pre-confirm lookup proceeds unverified (normal returns are not blocked)
    vi.spyOn(console, "error").mockImplementation(() => {});
    const o = await started();
    const res = await handlePaymentReturn(successReq({ paymentKey: "mock_pk_x1", orderId: o.ref, amount: String(o.amount) }), "mock", "success", w.routes);
    expect(res.headers.get("location")).toBe(resultUrl(o));
    expect(await row(o.paymentId)).toMatchObject({ status: "CONFIRMING", order_status: "PAYMENT_CONFIRMING" });
  });

  it("PR-12 hold already expired at return → no confirm, order EXPIRED", async () => {
    const w = world();
    const mock = w.provider as MockPaymentProvider;
    const o = await started();
    const key = await authorize(mock, o);
    await fx.makeDue(o.orderId);
    const res = await handlePaymentReturn(successReq({ paymentKey: key, orderId: o.ref, amount: String(o.amount) }), "mock", "success", w.routes);
    expect(res.headers.get("location")).toBe(resultUrl(o));
    expect(mock.control.confirmCalls).toBe(0);
    expect((await row(o.paymentId)).order_status).toBe("EXPIRED");
  });

  it("PR-13 form POST return is accepted like GET", async () => {
    const w = world();
    const o = await started();
    const key = await authorize(w.provider as MockPaymentProvider, o);
    const req = new Request(`${ORIGIN}/payments/return/mock/success`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ paymentKey: key, orderId: o.ref, amount: String(o.amount) }).toString(),
    });
    expect((await handlePaymentReturn(req, "mock", "success", w.routes)).headers.get("location")).toBe(resultUrl(o));
    expect((await row(o.paymentId)).order_status).toBe("PAID");
  });
});

describe("fail return", () => {
  it("PR-20 READY attempt → CANCELED (nothing charged), order stays PENDING with its holds; the code is logged as a token only", async () => {
    const w = world();
    const o = await started();
    const res = await handlePaymentReturn(failReq({ code: "PAY_PROCESS_CANCELED", message: "<script>사용자 취소</script>", orderId: o.ref }, cookie(o.p)), "mock", "fail", w.routes);
    expect(res.headers.get("location")).toBe(resultUrl(o));
    expect(await row(o.paymentId)).toMatchObject({ status: "CANCELED", order_status: "PENDING" });
    expect((await fx.state(o.orderId)).holds).toEqual(["ACTIVE"]);
    const logs = await fx.q(`SELECT note FROM payment_status_logs WHERE payment_id = $1 AND to_status = 'CANCELED'`, [o.paymentId]);
    expect(logs).toEqual([{ note: "fail return: PAY_PROCESS_CANCELED" }]);
    const odd = await started();
    await handlePaymentReturn(failReq({ code: "<b>x</b>", orderId: odd.ref }, cookie(odd.p)), "mock", "fail", w.routes);
    expect((await fx.q(`SELECT note FROM payment_status_logs WHERE payment_id = $1 AND to_status = 'CANCELED'`, [odd.paymentId]))[0].note).toBe("fail return: UNCLASSIFIED");
  });

  it("PR-21 a fail return never touches an attempt already in confirm (CONFIRMING / SUCCEEDED) or another browser's order", async () => {
    const w = world();
    const mock = w.provider as MockPaymentProvider;
    const o = await started();
    const key = await authorize(mock, o);
    await handlePaymentReturn(successReq({ paymentKey: key, orderId: o.ref, amount: String(o.amount) }), "mock", "success", w.routes);
    await handlePaymentReturn(failReq({ code: "PAY_PROCESS_CANCELED", orderId: o.ref }), "mock", "fail", w.routes);
    expect(await row(o.paymentId)).toMatchObject({ status: "SUCCEEDED", order_status: "PAID" });
    const o2 = await started();
    const other = await fx.person();
    expect((await handlePaymentReturn(failReq({ code: "X", orderId: o2.ref }, cookie(other)), "mock", "fail", w.routes)).headers.get("location")).toBe(INVALID);
    expect((await row(o2.paymentId)).status).toBe("READY");
  });
});

describe("GET /orders/{orderId}/payments/{paymentId}", () => {
  const get = (o: { orderId: string; paymentId: string }, cookieHeader?: string) =>
    handlePaymentStatus(new Request(`${ORIGIN}/api/v1/orders/${o.orderId}/payments/${o.paymentId}`, { headers: cookieHeader ? { cookie: cookieHeader } : {} }), o, { tx: () => fx.txDeps() });

  it("PR-30 owner session: status + order status + buyer message, no PG data, no-store; follows the flow to PAID", async () => {
    const w = world();
    const o = await started();
    let res = await get(o, cookie(o.p, true));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ paymentId: o.paymentId, status: "READY", orderStatus: "PENDING", message: expect.any(String) });
    const key = await authorize(w.provider as MockPaymentProvider, o);
    await handlePaymentReturn(successReq({ paymentKey: key, orderId: o.ref, amount: String(o.amount) }), "mock", "success", w.routes);
    res = await get(o, cookie(o.p, true));
    const body = await res.json();
    expect(body).toMatchObject({ status: "SUCCEEDED", orderStatus: "PAID", message: "결제가 완료되었습니다." });
    expect(JSON.stringify(body)).not.toContain(key);
  });

  it("PR-31 access: no cookie 401, other browser 401 BROWSER_BINDING_MISMATCH, other subject / other order / bad id 404", async () => {
    const o = await started();
    const o2 = await started();
    expect((await get(o)).status).toBe(401);
    const other = await fx.person();
    expect((await get(o, `${BINDING_COOKIE}=${other.binding}; ${IDENTITY_SESSION_COOKIE}=${o.p.token}`)).status).toBe(401);
    expect((await get(o, cookie(other, true))).status).toBe(404);
    expect((await get({ orderId: o.orderId, paymentId: o2.paymentId }, cookie(o.p, true))).status).toBe(404);
    expect((await get({ orderId: o.orderId, paymentId: "not-a-uuid" }, cookie(o.p, true))).status).toBe(404);
  });
});

describe("return path hardening", () => {
  it("PR-40 a fail return WITHOUT the binding cookie (forgery / mobile) changes nothing; the attempt stays usable and the real success still pays", async () => {
    const w = world();
    const o = await started();
    const res = await handlePaymentReturn(failReq({ code: "PAY_PROCESS_CANCELED", orderId: o.ref }), "mock", "fail", w.routes);
    expect(res.headers.get("location")).toBe(resultUrl(o));
    expect(await row(o.paymentId)).toMatchObject({ status: "READY", order_status: "PENDING" });
    const key = await authorize(w.provider as MockPaymentProvider, o);
    await handlePaymentReturn(successReq({ paymentKey: key, orderId: o.ref, amount: String(o.amount) }), "mock", "success", w.routes);
    expect((await row(o.paymentId)).order_status).toBe("PAID");
  });

  it("PR-41 forged success without cookie and with a paymentKey the PG never issued → refused by the pre-confirm lookup (NOT_FOUND): nothing written, no confirm (residual risk closed)", async () => {
    const w = world();
    const o = await started();
    const res = await handlePaymentReturn(successReq({ paymentKey: "mock_pk_forged_0001", orderId: o.ref, amount: String(o.amount) }), "mock", "success", w.routes);
    expect(res.headers.get("location")).toBe(INVALID);
    expect(await row(o.paymentId)).toMatchObject({ status: "READY", provider_payment_id: null, order_status: "PENDING" });
    expect((w.provider as MockPaymentProvider).control.confirmCalls).toBe(0);
  });

  it("PR-42 success + fail of the same attempt concurrently (same browser) → exactly one wins; never both, never a sale on a canceled attempt", async () => {
    const w = world();
    const o = await started();
    const key = await authorize(w.provider as MockPaymentProvider, o);
    await Promise.all([
      handlePaymentReturn(successReq({ paymentKey: key, orderId: o.ref, amount: String(o.amount) }, cookie(o.p)), "mock", "success", w.routes),
      handlePaymentReturn(failReq({ code: "PAY_PROCESS_CANCELED", orderId: o.ref }, cookie(o.p)), "mock", "fail", w.routes),
    ]);
    const r = await row(o.paymentId);
    expect([["SUCCEEDED", "PAID"], ["CANCELED", "PENDING"]]).toContainEqual([r.status, r.order_status]);
  });

  it("PR-43 a late return of a REPLACED attempt is refused (NO_CHANGE) and never confirms; the new attempt is unaffected", async () => {
    const w = world();
    const mock = w.provider as MockPaymentProvider;
    const o = await started();
    const key = await authorize(mock, o);
    const s2 = await startPayment(
      { tx: fx.txDeps(), methods: DEV_PAYMENT_METHOD_CONFIG, provider: "MOCK", clientKey: "m", appOrigin: ORIGIN, orderName: () => "t", rateLimit: fx.orderDeps().rateLimit },
      { orderId: o.orderId, method: "CARD", sessionTokenHash: sha256Hex(o.p.token), bindingHash: sha256Hex(o.p.binding), idempotencyKeyHash: idempotencyKeyHash(randomUUID()) },
    );
    await handlePaymentReturn(successReq({ paymentKey: key, orderId: o.ref, amount: String(o.amount) }), "mock", "success", w.routes);
    expect(mock.control.confirmCalls).toBe(0);
    expect((await row(o.paymentId)).status).toBe("CANCELED");
    expect((await row(s2.body.paymentId)).status).toBe("READY");
  });

  it("PR-44 paymentKey authorised for ANOTHER attempt → the PG approval does not match this attempt: never sold on the wrong order", async () => {
    const w = world();
    const mock = w.provider as MockPaymentProvider;
    const a = await started();
    const b = await started();
    const keyA = await authorize(mock, a);
    await handlePaymentReturn(successReq({ paymentKey: keyA, orderId: b.ref, amount: String(b.amount) }), "mock", "success", w.routes);
    expect((await row(b.paymentId)).order_status).not.toBe("PAID");
    expect((await row(a.paymentId)).status).toBe("READY");
  });
});

describe("Mock payment window (local/test only)", () => {
  const md = (enabled = true): MockCheckoutDeps => ({ enabled: () => enabled, appOrigin: () => ORIGIN, tx: () => fx.txDeps(), mock: () => sharedMock });
  const post = (fields: Record<string, string>, h: Record<string, string> = {}, d = md()) =>
    handleMockCheckout(new Request(`${ORIGIN}/api/v1/mock/payments/checkout`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/x-www-form-urlencoded", ...h }, body: new URLSearchParams(fields).toString() }), d);
  const follow = async (res: Response, w: ReturnType<typeof world>, p: BookingPerson) => {
    const u = new URL(res.headers.get("location")!);
    const kind = u.pathname.endsWith("/success") ? "success" : "fail";
    return handlePaymentReturn(new Request(u, { headers: { cookie: cookie(p) } }), "mock", kind, w.routes);
  };

  it("PR-50 APPROVE → 303 to the attempt's success URL; following it through the REAL return route pays the order", async () => {
    const w = world();
    const o = await started();
    const res = await post({ orderId: o.ref, outcome: "APPROVE", successUrl: o.checkout.successUrl, failUrl: o.checkout.failUrl }, { cookie: cookie(o.p) });
    expect(res.status).toBe(303);
    const loc = new URL(res.headers.get("location")!);
    expect(`${loc.origin}${loc.pathname}`).toBe(`${ORIGIN}/payments/return/mock/success`);
    expect(loc.searchParams.get("amount")).toBe(String(o.amount));
    expect((await follow(res, w, o.p)).headers.get("location")).toBe(resultUrl(o));
    expect((await row(o.paymentId)).order_status).toBe("PAID");
  });

  it.each([["APPROVE_EASY_PAY", "SUCCEEDED", "PAID"], ["DISALLOWED", "SUCCEEDED", "REVIEW_REQUIRED"], ["DECLINE", "FAILED", "PENDING"], ["INDETERMINATE", "CONFIRMING", "PAYMENT_CONFIRMING"], ["CANCEL", "CANCELED", "PENDING"]] as const)(
    "PR-51 %s → payment %s / order %s",
    async (outcome, ps, os) => {
      const w = world();
      const o = await started(1, outcome === "APPROVE_EASY_PAY" ? "EASY_PAY" : "CARD");
      await follow(await post({ orderId: o.ref, outcome }, { cookie: cookie(o.p) }), w, o.p);
      expect(await row(o.paymentId)).toMatchObject({ status: ps, order_status: os });
    },
  );

  it("PR-52 refusals: disabled 404, cross-site 403, no binding 401, other browser 404, unknown / bad form 404/400, used or expired attempt 409", async () => {
    const o = await started();
    const other = await fx.person();
    expect((await post({ orderId: o.ref, outcome: "APPROVE" }, { cookie: cookie(o.p) }, md(false))).status).toBe(404);
    expect((await post({ orderId: o.ref, outcome: "APPROVE" }, { cookie: cookie(o.p), origin: "https://evil.example" })).status).toBe(403);
    expect((await post({ orderId: o.ref, outcome: "APPROVE" })).status).toBe(401);
    expect((await post({ orderId: o.ref, outcome: "APPROVE" }, { cookie: cookie(other) })).status).toBe(404);
    expect((await post({ orderId: `nzp_${"B".repeat(32)}`, outcome: "APPROVE" }, { cookie: cookie(o.p) })).status).toBe(404);
    expect((await post({ orderId: o.ref, outcome: "PAY_TWICE" }, { cookie: cookie(o.p) })).status).toBe(400);
    const w = world();
    await follow(await post({ orderId: o.ref, outcome: "APPROVE" }, { cookie: cookie(o.p) }), w, o.p);
    expect((await post({ orderId: o.ref, outcome: "APPROVE" }, { cookie: cookie(o.p) })).status).toBe(409);
    const e = await started();
    await fx.q(`UPDATE payments SET checkout_expires_at = now() - interval '1 second' WHERE id = $1`, [e.paymentId]);
    expect((await post({ orderId: e.ref, outcome: "APPROVE" }, { cookie: cookie(e.p) })).status).toBe(409);
  });
});

describe("payment start rate limit (DRAFT numbers)", () => {
  it("PR-60 payment.start.order: 6 starts per order per 10 minutes, the 7th → 429 RATE_LIMITED with retryAfterSeconds; an exact replay is not counted", async () => {
    const o = await started(); // 1st
    const d = { tx: fx.txDeps(), methods: DEV_PAYMENT_METHOD_CONFIG, provider: "MOCK" as const, clientKey: "m", appOrigin: ORIGIN, orderName: () => "t", rateLimit: fx.orderDeps().rateLimit };
    const key = randomUUID();
    const go = (k = randomUUID()) => startPayment(d, { orderId: o.orderId, method: "CARD", sessionTokenHash: sha256Hex(o.p.token), bindingHash: sha256Hex(o.p.binding), idempotencyKeyHash: idempotencyKeyHash(k) });
    await go(key); // 2nd
    for (let i = 0; i < 3; i++) await go(key); // replays: not counted
    for (let i = 0; i < 4; i++) await go(); // 3rd..6th
    await expect(go()).rejects.toMatchObject({ code: "RATE_LIMITED", status: 429, details: { retryAfterSeconds: expect.any(Number) } });
  });
});

describe("return nonce (rn)", () => {
  const nonceOf = (u: string) => new URL(u).searchParams.get("rn")!;
  const flowWith = (required: boolean) => {
    const w = world();
    return { ...w, routes: { ...w.routes, flow: () => ({ ...w.flow, nonceRequired: required }) } };
  };
  it("PR-70 the start response carries a fresh rn whose sha256 is stored; an exact replay returns the same rn", async () => {
    const o = await started();
    const rn = nonceOf(o.checkout.successUrl);
    expect(nonceOf(o.checkout.failUrl)).toBe(rn);
    const [r] = await fx.q(`SELECT return_nonce_hash FROM payments WHERE id = $1`, [o.paymentId]);
    expect(r.return_nonce_hash).toBe(createHash("sha256").update(rn).digest("hex"));
  });

  it("PR-71 correct rn without any cookie (mobile) → paid; wrong / malformed rn → refused before Tx1, nothing written", async () => {
    const w = world();
    const mock = w.provider as MockPaymentProvider;
    const o = await started();
    const key = await authorize(mock, o);
    const q = { paymentKey: key, orderId: o.ref, amount: String(o.amount) };
    for (const bad of ["A".repeat(43), "short", nonceOf((await started()).checkout.successUrl)])
      expect((await handlePaymentReturn(successReq({ ...q, rn: bad }), "mock", "success", w.routes)).headers.get("location")).toBe(INVALID);
    expect(await row(o.paymentId)).toMatchObject({ status: "READY" });
    expect(mock.control.confirmCalls).toBe(0);
    expect((await handlePaymentReturn(successReq({ ...q, rn: nonceOf(o.checkout.successUrl) }), "mock", "success", w.routes)).headers.get("location")).toBe(resultUrl(o));
    expect((await row(o.paymentId)).order_status).toBe("PAID");
  });

  it("PR-72 PAYMENT_RETURN_NONCE_REQUIRED: a success return without rn is refused (nothing written); with it → paid", async () => {
    const w = flowWith(true);
    const mock = w.provider as MockPaymentProvider;
    const o = await started();
    const key = await authorize(mock, o);
    const q = { paymentKey: key, orderId: o.ref, amount: String(o.amount) };
    expect((await handlePaymentReturn(successReq(q, cookie(o.p)), "mock", "success", w.routes)).headers.get("location")).toBe(INVALID);
    expect((await row(o.paymentId)).status).toBe("READY");
    await handlePaymentReturn(successReq({ ...q, rn: nonceOf(o.checkout.successUrl) }), "mock", "success", w.routes);
    expect((await row(o.paymentId)).order_status).toBe("PAID");
  });

  it("PR-73 fail return: the attempt's rn authorises the cancel without a cookie (mobile); a wrong rn does nothing", async () => {
    const w = world();
    const o = await started();
    expect((await handlePaymentReturn(failReq({ code: "PAY_PROCESS_CANCELED", orderId: o.ref, rn: "B".repeat(43) }), "mock", "fail", w.routes)).headers.get("location")).toBe(INVALID);
    expect((await row(o.paymentId)).status).toBe("READY");
    await handlePaymentReturn(failReq({ code: "PAY_PROCESS_CANCELED", orderId: o.ref, rn: nonceOf(o.checkout.failUrl) }), "mock", "fail", w.routes);
    expect(await row(o.paymentId)).toMatchObject({ status: "CANCELED", order_status: "PENDING" });
  });

  it("PR-74 Mock payment window keeps rn like the PG: full flow in required mode without cookies on the return; foreign return URLs refused", async () => {
    const w = flowWith(true);
    const o = await started();
    const md: MockCheckoutDeps = { enabled: () => true, appOrigin: () => ORIGIN, tx: () => fx.txDeps(), mock: () => sharedMock };
    const post = (f: Record<string, string>) =>
      handleMockCheckout(new Request(`${ORIGIN}/api/v1/mock/payments/checkout`, { method: "POST", headers: { origin: ORIGIN, cookie: cookie(o.p), "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(f).toString() }), md);
    for (const bad of ["https://evil.example/payments/return/mock/success", `${ORIGIN}/payments/return/toss/success`, `${ORIGIN}/payments/return/mock/success?rn=x&next=/a`, "not a url"])
      expect((await post({ orderId: o.ref, outcome: "APPROVE", successUrl: bad, failUrl: o.checkout.failUrl })).status).toBe(400);
    const res = await post({ orderId: o.ref, outcome: "APPROVE", successUrl: o.checkout.successUrl, failUrl: o.checkout.failUrl });
    const loc = new URL(res.headers.get("location")!);
    expect(loc.searchParams.get("rn")).toBe(nonceOf(o.checkout.successUrl));
    await handlePaymentReturn(new Request(loc), "mock", "success", w.routes);
    expect((await row(o.paymentId)).order_status).toBe("PAID");
  });
});

describe("pre-confirm PG check and expiry evidence (2026-12-01)", () => {
  it("PR-80 the PG's facts must match: another order's key, an ended authentication, a lookup outage", async () => {
    const w = world();
    const mock = w.provider as MockPaymentProvider;
    const a = await started();
    const b = await started();
    const keyA = await authorize(mock, a);
    // key authorised for order A returned with order B's reference → refused, B untouched
    expect((await handlePaymentReturn(successReq({ paymentKey: keyA, orderId: b.ref, amount: String(b.amount) }), "mock", "success", w.routes)).headers.get("location")).toBe(INVALID);
    expect((await row(b.paymentId)).status).toBe("READY");
    // a lookup that throws → proceeds on nonce + reference, the normal return still pays
    const flaky: PaymentProvider = { name: "MOCK", confirm: (i) => mock.confirm(i), getPaymentByKey: async () => ({ kind: "INDETERMINATE", reason: "timeout" }) };
    const wf = world(flaky);
    await handlePaymentReturn(successReq({ paymentKey: keyA, orderId: a.ref, amount: String(a.amount), rn: new URL(a.checkout.successUrl).searchParams.get("rn")! }), "mock", "success", wf.routes);
    expect((await row(a.paymentId)).order_status).toBe("PAID");
    // the PG already ended the authentication (declined earlier elsewhere) → nothing to confirm, attempt stays READY
    const c = await started();
    const keyC = await authorize(mock, c);
    mock.control.queueConfirm({ kind: "decline", code: "REJECT_CARD_COMPANY" });
    await mock.confirm({ providerPaymentId: keyC, merchantPaymentRef: c.ref, amount: BigInt(c.amount), idempotencyKey: "someone-else-key-0001" });
    mock.control.confirmCalls = 0;
    expect((await handlePaymentReturn(successReq({ paymentKey: keyC, orderId: c.ref, amount: String(c.amount) }), "mock", "success", w.routes)).headers.get("location")).toBe(resultUrl(c));
    expect((await row(c.paymentId)).status).toBe("READY");
    expect(mock.control.confirmCalls).toBe(0);
  });

  it("PR-81 a return after the PG's 10 minutes: confirm → expired, lookup → ABORTED with matching facts → failure applied (hold left → PENDING with holds, Step 5 rules)", async () => {
    const clock = new FixedClock("2026-12-01T05:00:00Z");
    const mock = new MockPaymentProvider("test", clock);
    const w = world(mock);
    const o = await started();
    const key = await authorize(mock, o);
    clock.advance(11 * 60_000);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await handlePaymentReturn(successReq({ paymentKey: key, orderId: o.ref, amount: String(o.amount) }), "mock", "success", w.routes);
    expect(res.headers.get("location")).toBe(resultUrl(o));
    expect(await row(o.paymentId)).toMatchObject({ status: "FAILED", order_status: "PENDING" });
    expect((await fx.state(o.orderId)).holds).toEqual(["ACTIVE"]);
    const [p] = await fx.q(`SELECT failure_code FROM payments WHERE id = $1`, [o.paymentId]);
    expect(p.failure_code).toBe("REPORTED:ABORTED");
  });

  it("PR-82 expired confirm but the lookup facts do not match (other MID) → NO failure: CONFIRMING kept for recovery / review", async () => {
    const clock = new FixedClock("2026-12-01T06:00:00Z");
    const real = new MockPaymentProvider("test", clock);
    let calls = 0;
    const odd: PaymentProvider = {
      name: "MOCK",
      confirm: (i) => real.confirm(i),
      getPaymentByKey: async (q) => {
        const r = await real.getPaymentByKey(q);
        return ++calls === 1 || r.kind !== "REPORTED" ? r : { ...r, merchantId: "someone_else" };
      },
    };
    const w = world(odd);
    const o = await started();
    const key = await authorize(real, o);
    clock.advance(11 * 60_000);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await handlePaymentReturn(successReq({ paymentKey: key, orderId: o.ref, amount: String(o.amount) }), "mock", "success", w.routes);
    expect(await row(o.paymentId)).toMatchObject({ status: "CONFIRMING", order_status: "PAYMENT_CONFIRMING" });
  });
});
