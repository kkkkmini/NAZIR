/**
 * PRC-01~ (Step 6) — Recovery Worker against a REAL PostgreSQL with the Mock provider: interrupted CONFIRMING,
 * UNKNOWN, lookup / fixed-key confirm resend, never failing on NOT_FOUND / errors / time, leases and concurrency,
 * prolonged alert, Step 5 expiry coexistence, return-path crash windows.
 */
import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { PrismaClient } from "../../../src/generated/prisma/client";
import { runExpiryBatch } from "../../../src/server/booking/expiry-job";
import { idempotencyKeyHash } from "../../../src/server/booking/idempotency";
import { loadDbPoolConfig } from "../../../src/server/config/db-pool-config";
import { buildPgPoolConfig } from "../../../src/server/db/pg-adapter";
import { FixedClock } from "../../../src/server/lib/clock";
import { sha256Hex } from "../../../src/server/lib/crypto/hmac";
import { DEV_PAYMENT_METHOD_CONFIG } from "../../../src/server/payments/method-config";
import { MOCK_MERCHANT_ID, MockPaymentProvider } from "../../../src/server/payments/providers/mock";
import type { PaymentProvider } from "../../../src/server/payments/providers/types";
import { backoffMs, runRecoveryBatch, type RecoveryDeps } from "../../../src/server/payments/recovery";
import { handlePaymentRecoveryJob } from "../../../src/server/payments/recovery-route";
import { confirmIdempotencyKey } from "../../../src/server/payments/return-flow";
import { startPayment } from "../../../src/server/payments/start-payment";
import { enterConfirm } from "../../../src/server/payments/tx1";
import { bookingFixtures } from "./helpers/booking";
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

const mockClock = new FixedClock("2026-12-01T03:00:00Z");
const mock = new MockPaymentProvider("test", mockClock);
beforeEach(async () => {
  mock.control.confirmCalls = 0;
  mock.control.lookupCalls = 0;
  expect(mock.control.pendingFaults()).toBe(0);
  // each test sees only its own rows: park every leftover in-flight payment far in the future
  await fx.q(`UPDATE payments SET next_requery_at = now() + interval '10 years' WHERE status IN ('CONFIRMING','UNKNOWN')`);
});
const deps = (provider: PaymentProvider = mock, mids = [MOCK_MERCHANT_ID]): RecoveryDeps => ({ tx: fx.txDeps(), provider, policy: { expectedMerchantIds: mids } });

/** Order + READY attempt + PG authentication + Tx1 committed (= the return request died right after Tx1). */
async function afterTx1(o: { authorize?: boolean } = {}) {
  const w = await fx.world();
  const p = await fx.person();
  const r = await fx.createFor(p, w, w.seats.slice(0, 1));
  const orderId = r.body.orderId as string;
  const s = await startPayment(
    { tx: fx.txDeps(), methods: DEV_PAYMENT_METHOD_CONFIG, provider: "MOCK", clientKey: "m", appOrigin: "https://x.invalid", orderName: () => "t", rateLimit: fx.orderDeps().rateLimit },
    { orderId, method: "CARD", sessionTokenHash: sha256Hex(p.token), bindingHash: sha256Hex(p.binding), idempotencyKeyHash: idempotencyKeyHash(randomUUID()) },
  );
  const key = `mock_pk_${randomUUID()}`;
  const amount = BigInt(s.body.checkout.amount.value);
  if (o.authorize !== false) await mock.control.authorize({ providerPaymentId: key, merchantPaymentRef: s.body.checkout.orderId, amount, method: { methodType: "CARD", methodRaw: "카드", cardCompany: "SHINHAN" } });
  const t1 = await enterConfirm(fx.txDeps(), { provider: "MOCK", merchantPaymentRef: s.body.checkout.orderId, providerPaymentId: key, amount });
  expect(t1.kind).toBe("confirming");
  return { orderId, paymentId: s.body.paymentId, ref: s.body.checkout.orderId, key, amount };
}
const elapseProtection = (orderId: string) => fx.q(`UPDATE orders SET confirm_protected_until = now() - interval '1 second' WHERE id = $1`, [orderId]);
const ageConfirm = (paymentId: string, min: number) => fx.q(`UPDATE payments SET confirm_started_at = now() - $2::int * interval '1 minute' WHERE id = $1`, [paymentId, min]);
const makeDueNow = (paymentId: string) => fx.q(`UPDATE payments SET next_requery_at = NULL WHERE id = $1`, [paymentId]);
const row = async (id: string) =>
  (await fx.q<Record<string, any>>(`SELECT p.status, p.role, p.requery_count, p.next_requery_at, p.last_verified_at, o.status AS order_status FROM payments p JOIN orders o ON o.id = p.order_id WHERE p.id = $1`, [id]))[0]; // eslint-disable-line @typescript-eslint/no-explicit-any
const holds = async (orderId: string) => (await fx.state(orderId)).holds;

describe("Recovery Worker", () => {
  it("PRC-01 Tx1 committed, server died before confirm: CONFIRMING inside protection is NOT touched; after it → Tx3 + confirm resent with the SAME key → PAID", async () => {
    const a = await afterTx1();
    expect((await runRecoveryBatch(deps())).claimed).toBe(0); // protected: the return request owns it
    await elapseProtection(a.orderId);
    const spy = vi.spyOn(mock, "confirm");
    const s = await runRecoveryBatch(deps());
    expect(s).toMatchObject({ claimed: 1, confirmResent: 1, outcomes: { PAID: 1 } });
    expect(spy.mock.calls[0][0].idempotencyKey).toBe(confirmIdempotencyKey(a.paymentId));
    expect(await row(a.paymentId)).toMatchObject({ status: "SUCCEEDED", role: "PRIMARY", order_status: "PAID" });
  });

  it("PRC-02 PG approved, server died before Tx2 → lookup finds the approval, Tx2 sells; no second confirm", async () => {
    const a = await afterTx1();
    expect((await mock.confirm({ providerPaymentId: a.key, merchantPaymentRef: a.ref, amount: a.amount, idempotencyKey: confirmIdempotencyKey(a.paymentId) })).kind).toBe("APPROVED");
    await elapseProtection(a.orderId);
    mock.control.confirmCalls = 0;
    const s = await runRecoveryBatch(deps());
    expect(s).toMatchObject({ confirmResent: 0, outcomes: { PAID: 1 } });
    expect(mock.control.confirmCalls).toBe(0);
    expect((await row(a.paymentId)).order_status).toBe("PAID");
  });

  it("PRC-03 PG never saw the payment (lookup NOT_FOUND) → stays UNKNOWN, seats protected, rescheduled with backoff; never FAILED", async () => {
    const a = await afterTx1({ authorize: false });
    await elapseProtection(a.orderId);
    const s = await runRecoveryBatch(deps());
    expect(s.outcomes.PENDING).toBe(1);
    expect(mock.control.confirmCalls).toBe(0); // NOT_FOUND: no resend while undecided
    const r = await row(a.paymentId);
    expect(r).toMatchObject({ status: "UNKNOWN", order_status: "PAYMENT_UNKNOWN", requery_count: 1 });
    expect(r.last_verified_at).not.toBeNull(); // the PG answered (NOT_FOUND)
    expect(new Date(r.next_requery_at).getTime()).toBeGreaterThan(Date.now() + backoffMs(0) - 5_000);
    expect(await holds(a.orderId)).toEqual(["CONFIRMING"]);
    expect((await runRecoveryBatch(deps())).claimed).toBe(0); // not due yet
  });

  it("PRC-04 outside the confirm resend window: lookup only, no confirm; elapsed time alone never fails the payment", async () => {
    const a = await afterTx1({ authorize: false });
    await elapseProtection(a.orderId);
    await ageConfirm(a.paymentId, 60);
    for (let i = 0; i < 3; i++) {
      await makeDueNow(a.paymentId);
      await runRecoveryBatch(deps());
    }
    expect(mock.control.confirmCalls).toBe(0);
    expect(await row(a.paymentId)).toMatchObject({ status: "UNKNOWN", requery_count: 3 });
  });

  it("PRC-05 confirm resend DECLINED → failure applied (evidence), order back to PENDING with holds", async () => {
    const a = await afterTx1();
    await elapseProtection(a.orderId);
    mock.control.queueConfirm({ kind: "decline", code: "REJECT_CARD_COMPANY" });
    expect((await runRecoveryBatch(deps())).outcomes.FAILED).toBe(1);
    expect(await row(a.paymentId)).toMatchObject({ status: "FAILED", order_status: "PENDING" });
    expect(await holds(a.orderId)).toEqual(["ACTIVE"]);
  });

  it.each([["timeout"], ["transport_error"], ["server_error"], ["rate_limited"], ["unreadable"]] as const)(
    "PRC-06 lookup %s (PG state unknown) → no blind confirm resend, UNKNOWN kept, nothing failed",
    async (fault) => {
      const a = await afterTx1();
      await elapseProtection(a.orderId);
      mock.control.queueLookup({ kind: fault });
      expect((await runRecoveryBatch(deps())).confirmResent).toBe(0);
      expect(mock.control.confirmCalls).toBe(0);
      expect(await row(a.paymentId)).toMatchObject({ status: "UNKNOWN", order_status: "PAYMENT_UNKNOWN" });
    },
  );

  it("PRC-06b lookup NOT_FOUND → NO confirm resend while the NOT_FOUND policy is undecided (SBX-06/03); UNKNOWN kept, nothing failed", async () => {
    const a = await afterTx1();
    await elapseProtection(a.orderId);
    mock.control.queueLookup({ kind: "not_found" });
    expect((await runRecoveryBatch(deps())).confirmResent).toBe(0);
    expect(mock.control.confirmCalls).toBe(0);
    expect(await row(a.paymentId)).toMatchObject({ status: "UNKNOWN", order_status: "PAYMENT_UNKNOWN" });
  });

  it("PRC-06c past the resend window but authentication still valid at the PG → the expiry probe (same key) may legitimately approve → Tx2", async () => {
    const a = await afterTx1();
    await elapseProtection(a.orderId);
    await ageConfirm(a.paymentId, 12);
    const s = await runRecoveryBatch(deps());
    expect(s).toMatchObject({ confirmResent: 0, expiryProbes: 1, outcomes: { PAID: 1 } });
  });

  it("PRC-20 Tx1 then crash, PG authentication expired: lookup stays IN_PROGRESS → probe → EXPIRED_PAYMENT → lookup ABORTED (same key/ref/amount/MID) → FAILED; hold expired meanwhile → EXPIRED by Step 5 rules", async () => {
    const a = await afterTx1();
    await elapseProtection(a.orderId);
    await ageConfirm(a.paymentId, 12);
    mockClock.advance(11 * 60_000);
    await fx.makeDue(a.orderId);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = await runRecoveryBatch(deps());
    expect(s).toMatchObject({ expiryProbes: 1, outcomes: { FAILED: 1 } });
    expect(await row(a.paymentId)).toMatchObject({ status: "FAILED", order_status: "EXPIRED" });
    expect(await holds(a.orderId)).toEqual(["EXPIRED"]);
  });

  it("PRC-21 before the probe age (9–11 min) nothing is sent; NOT_FOUND / lookup failure never probe", async () => {
    const a = await afterTx1();
    await elapseProtection(a.orderId);
    await ageConfirm(a.paymentId, 10);
    await runRecoveryBatch(deps());
    expect(mock.control.confirmCalls).toBe(0);
    const b = await afterTx1({ authorize: false });
    await elapseProtection(b.orderId);
    await ageConfirm(b.paymentId, 30);
    await runRecoveryBatch(deps());
    expect(mock.control.confirmCalls).toBe(0);
    expect((await row(b.paymentId)).status).toBe("UNKNOWN");
  });

  it("PRC-22 lookup already ABORTED after a declined first answer → the same-key probe replays DECLINED → failure (evidence), never a guess", async () => {
    const a = await afterTx1();
    mock.control.queueConfirm({ kind: "decline", code: "REJECT_CARD_COMPANY" });
    await mock.confirm({ providerPaymentId: a.key, merchantPaymentRef: a.ref, amount: a.amount, idempotencyKey: confirmIdempotencyKey(a.paymentId) });
    await elapseProtection(a.orderId);
    const s = await runRecoveryBatch(deps());
    expect(s).toMatchObject({ expiryProbes: 1, outcomes: { FAILED: 1 } });
    expect((await row(a.paymentId)).order_status).toBe("PENDING");
  });

  it("PRC-16 lease fencing: a worker whose lease was taken over sends no confirm", async () => {
    const a = await afterTx1({ authorize: false });
    await elapseProtection(a.orderId);
    const lookupThenSteal: PaymentProvider = {
      name: "MOCK",
      confirm: (i) => mock.confirm(i),
      getPaymentByKey: async () => {
        await fx.q(`UPDATE payments SET next_requery_at = now() + interval '7 minutes' WHERE id = $1`, [a.paymentId]); // another worker's lease
        return { kind: "REPORTED", state: "AUTH_ONLY", providerPaymentId: "pk", merchantPaymentRef: null };
      },
    };
    vi.spyOn(console, "error").mockImplementation(() => {});
    const s = await runRecoveryBatch(deps(lookupThenSteal));
    expect(s.outcomes.ERROR).toBe(1);
    expect(mock.control.confirmCalls).toBe(0);
  });

  it("PRC-17 claims one row at a time and stops at the run budget (later rows keep their lease-free state for the next run)", async () => {
    const as = await Promise.all([1, 2].map(() => afterTx1()));
    for (const a of as) await elapseProtection(a.orderId);
    const s = await runRecoveryBatch({ ...deps(), runBudgetMs: 0 });
    expect(s.claimed).toBe(0);
    for (const a of as) expect((await row(a.paymentId)).next_requery_at).toBeNull();
    expect((await runRecoveryBatch(deps())).claimed).toBe(2);
  });

  it("PRC-07 late approval after the hold expired → Tx2 rules (no automatic loss): approval recorded, never a silent failure", async () => {
    const a = await afterTx1();
    await elapseProtection(a.orderId);
    await fx.makeDue(a.orderId); // hold_expires_at in the past — the confirm-started order keeps its seats protected
    await runRecoveryBatch(deps());
    const r = await row(a.paymentId);
    expect(r.status).toBe("SUCCEEDED");
    expect(["PAID", "REVIEW_REQUIRED"]).toContain(r.order_status);
  });

  it("PRC-08 approval with a method outside the start-time snapshot → EXCESS + REVIEW_REQUIRED, no ticket", async () => {
    const a = await afterTx1({ authorize: false });
    await mock.control.authorize({ providerPaymentId: a.key, merchantPaymentRef: a.ref, amount: a.amount, method: { methodType: "DISALLOWED", methodRaw: "가상계좌" } });
    await elapseProtection(a.orderId);
    expect((await runRecoveryBatch(deps())).outcomes.REVIEW).toBe(1);
    expect(await row(a.paymentId)).toMatchObject({ status: "SUCCEEDED", role: "EXCESS", order_status: "REVIEW_REQUIRED" });
  });

  it("PRC-09 already resolved by the return route meanwhile → idempotent, nothing changes", async () => {
    const a = await afterTx1();
    await elapseProtection(a.orderId);
    await runRecoveryBatch(deps());
    await makeDueNow(a.paymentId);
    expect((await runRecoveryBatch(deps())).claimed).toBe(0); // SUCCEEDED is never claimed
    expect((await row(a.paymentId)).order_status).toBe("PAID");
  });

  it("PRC-10 five workers in parallel → each due payment claimed once, confirm called once per payment", async () => {
    const as = await Promise.all([1, 2, 3].map(() => afterTx1()));
    for (const a of as) await elapseProtection(a.orderId);
    const spy = vi.spyOn(mock, "confirm");
    const runs = await Promise.all([1, 2, 3, 4, 5].map(() => runRecoveryBatch(deps())));
    expect(runs.reduce((n, r) => n + r.claimed, 0)).toBe(3);
    const perPayment = new Map<string, number>();
    for (const c of spy.mock.calls) perPayment.set(c[0].idempotencyKey, (perPayment.get(c[0].idempotencyKey) ?? 0) + 1);
    expect([...perPayment.values()]).toEqual([1, 1, 1]);
    for (const a of as) expect((await row(a.paymentId)).order_status).toBe("PAID");
  });

  it("PRC-11 worker crashed mid-item (provider throws) → lease kept, the next run after the lease retries and finishes", async () => {
    const a = await afterTx1();
    await elapseProtection(a.orderId);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const broken: PaymentProvider = { name: "MOCK", confirm: async () => { throw new Error("crash"); }, getPaymentByKey: async () => { throw new Error("crash"); } };
    expect((await runRecoveryBatch(deps(broken))).outcomes.ERROR).toBe(1);
    expect((await row(a.paymentId)).status).toBe("UNKNOWN"); // Tx3 had committed
    expect((await runRecoveryBatch(deps())).claimed).toBe(0); // lease still held
    await makeDueNow(a.paymentId); // = lease expired
    expect((await runRecoveryBatch(deps())).outcomes.PAID).toBe(1);
  });

  it("PRC-12 unresolved > 30 min → one PAYMENT_UNKNOWN_PROLONGED case (CRITICAL) + alert; repeated runs do not duplicate", async () => {
    const a = await afterTx1({ authorize: false });
    await elapseProtection(a.orderId);
    await runRecoveryBatch(deps()); // → UNKNOWN
    await fx.q(`UPDATE payments SET unknown_since = now() - interval '31 minutes' WHERE id = $1`, [a.paymentId]);
    await ageConfirm(a.paymentId, 40);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    for (let i = 0; i < 2; i++) {
      await makeDueNow(a.paymentId);
      await runRecoveryBatch(deps());
    }
    const cases = await fx.q(`SELECT case_type, severity, status FROM review_cases WHERE payment_id = $1`, [a.paymentId]);
    expect(cases).toEqual([{ case_type: "PAYMENT_UNKNOWN_PROLONGED", severity: "CRITICAL", status: "OPEN" }]);
    expect(err.mock.calls.some((c) => String(c[0]).startsWith("[ALERT][payment-recovery] payment unresolved"))).toBe(true);
    expect((await row(a.paymentId)).status).toBe("UNKNOWN");
  });

  it("PRC-13 Step 5 expiry job never touches a confirm-started order (UNKNOWN, hold expired)", async () => {
    const a = await afterTx1({ authorize: false });
    await elapseProtection(a.orderId);
    await runRecoveryBatch(deps());
    await fx.makeDue(a.orderId);
    await runExpiryBatch(fx.txDeps(), 50);
    expect(await row(a.paymentId)).toMatchObject({ status: "UNKNOWN", order_status: "PAYMENT_UNKNOWN" });
    expect(await holds(a.orderId)).toEqual(["CONFIRMING"]);
  });

  it("PRC-14 other provider's rows are not claimed; MID mismatch keeps UNKNOWN (H2) and alerts", async () => {
    const a = await afterTx1();
    await elapseProtection(a.orderId);
    const toss: PaymentProvider = { name: "TOSS", confirm: async () => ({ kind: "INDETERMINATE", reason: "timeout" }), getPaymentByKey: async () => ({ kind: "NOT_FOUND" }) };
    expect((await runRecoveryBatch(deps(toss))).claimed).toBe(0);
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await runRecoveryBatch(deps(mock, ["other_mid"]))).outcomes.PENDING).toBe(1);
    expect((await row(a.paymentId)).status).toBe("UNKNOWN");
  });

  it("PRC-15 job route: Bearer CRON_SECRET required; summary only, no-store", async () => {
    const secret = "s".repeat(40);
    const call = (h: Record<string, string>) => handlePaymentRecoveryJob(new Request("https://x.invalid/api/v1/internal/jobs/payment-recovery", { headers: h }), { cronSecret: () => secret, recovery: () => deps() });
    expect((await call({})).status).toBe(401);
    expect((await call({ authorization: "Bearer wrong" })).status).toBe(401);
    const ok = await call({ authorization: `Bearer ${secret}` });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect(Object.keys(await ok.json()).sort()).toEqual(["claimed", "confirmResent", "expiryProbes", "outcomes", "prolonged"]);
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await handlePaymentRecoveryJob(new Request("https://x.invalid/j", { headers: { authorization: "Bearer x" } }), { cronSecret: () => undefined, recovery: () => deps() })).status).toBe(503);
  });
});
