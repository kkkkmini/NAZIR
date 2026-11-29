/**
 * PSN-01~09 (Step 6 1차-A, A-030 / A-058) — the payment-method allow-list snapshot against a REAL PostgreSQL: written at
 * payment start, immutable, and the ONLY allow-list Tx2 uses (no fallback to the current configuration).
 * Flow: createOrder → startPayment (with an explicit configuration) → Tx1 → Tx2.
 */
import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { PrismaClient } from "../../../src/generated/prisma/client";
import { idempotencyKeyHash } from "../../../src/server/booking/idempotency";
import { loadDbPoolConfig } from "../../../src/server/config/db-pool-config";
import { buildPgPoolConfig } from "../../../src/server/db/pg-adapter";
import { sha256Hex } from "../../../src/server/lib/crypto/hmac";
import { type PaymentMethodConfig } from "../../../src/server/payments/method-config";
import type { NormalizedApprovedPayment } from "../../../src/server/payments/providers/types";
import { startPayment } from "../../../src/server/payments/start-payment";
import { enterConfirm } from "../../../src/server/payments/tx1";
import { applyApproval, confirmSale } from "../../../src/server/payments/tx2-sale";
import { applyPaymentFailure } from "../../../src/server/payments/tx-failure";
import { bookingFixtures, type BookingPerson } from "./helpers/booking";
import { mkPayment } from "./helpers/fixtures";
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
const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});

const MID = "test_mid_snapshot";
/** The caller's policy: the merchant allowlist only. The allowList field is deliberately WRONG to prove it is ignored. */
const CALLER = { expectedMerchantIds: [MID], allowList: { card: true, cardCompanies: ["KOOKMIN", "SHINHAN", "HYUNDAI"], easyPayProviders: ["TOSSPAY", "NAVERPAY"] } };

const config = (cardCompanies: string[], easyPayProviders: string[] = []): PaymentMethodConfig => ({
  card: cardCompanies.length ? { variantKey: "card_ui", cardCompanies } : null,
  easyPay: easyPayProviders.length ? { variantKey: "easy_ui", providers: easyPayProviders } : null,
  allowList: { card: cardCompanies.length > 0, cardCompanies, easyPayProviders },
});

async function pending() {
  const w = await fx.world();
  const p = await fx.person();
  const r = await fx.createFor(p, w, w.seats.slice(0, 1));
  return { p, orderId: r.body.orderId as string, total: BigInt(r.body.totalAmount as number) };
}
const start = (p: BookingPerson, orderId: string, methods: PaymentMethodConfig, method: "CARD" | "EASY_PAY" = "CARD", key = randomUUID()) =>
  startPayment(
    { tx: fx.txDeps(), methods, provider: "MOCK", clientKey: "mock", appOrigin: "https://x.invalid", orderName: () => "t", rateLimit: fx.orderDeps().rateLimit },
    { orderId, method, sessionTokenHash: sha256Hex(p.token), bindingHash: sha256Hex(p.binding), idempotencyKeyHash: idempotencyKeyHash(key) },
  );
async function confirming(methods: PaymentMethodConfig) {
  const o = await pending();
  const s = await start(o.p, o.orderId, methods);
  const key = `pk_${randomUUID().replace(/-/g, "")}`;
  expect((await enterConfirm(fx.txDeps(), { provider: "MOCK", merchantPaymentRef: s.body.checkout.orderId, providerPaymentId: key, amount: o.total })).kind).toBe("confirming");
  return { ...o, paymentId: s.body.paymentId, ref: s.body.checkout.orderId, key };
}
const approved = (c: { ref: string; key: string; total: bigint }, card = "SHINHAN", o: Partial<NormalizedApprovedPayment> = {}): NormalizedApprovedPayment => ({
  providerPaymentId: c.key,
  merchantPaymentRef: c.ref,
  merchantId: MID,
  approvedAmount: c.total,
  currency: "KRW",
  approvedAt: new Date("2026-11-29T09:00:00.000Z"),
  pgTransactionId: `txn_${randomUUID().replace(/-/g, "")}`,
  methodType: "CARD",
  methodRaw: "카드",
  cardCompany: card,
  easyPayProvider: null,
  unmapped: [],
  ...o,
});
const sale = (a: NormalizedApprovedPayment) => confirmSale(fx.txDeps(), { provider: "MOCK", approved: a, source: "RETURN" }, CALLER);
const snapshotOfRow = async (paymentId: string) => (await fx.q(`SELECT method_policy_snapshot FROM payments WHERE id = $1`, [paymentId]))[0].method_policy_snapshot;
const cases = async (orderId: string) => (await fx.q(`SELECT case_type, severity, detail FROM review_cases WHERE order_id = $1 ORDER BY case_type`, [orderId]));

describe("payment-method policy snapshot", () => {
  it("PSN-01 payment start stores the allow-list in force (v1 shape); it can never be changed afterwards (23001), not even from NULL", async () => {
    const o = await pending();
    const s = await start(o.p, o.orderId, config(["SHINHAN"], ["TOSSPAY"]));
    expect(await snapshotOfRow(s.body.paymentId)).toEqual({ v: 1, card: true, cardCompanies: ["SHINHAN"], easyPayProviders: ["TOSSPAY"] });
    await expect(fx.q(`UPDATE payments SET method_policy_snapshot = '{"v":1,"card":true,"cardCompanies":["KOOKMIN"],"easyPayProviders":[]}' WHERE id = $1`, [s.body.paymentId])).rejects.toMatchObject({ code: "23001" });
    await fx.q(`UPDATE payments SET method_policy_snapshot = method_policy_snapshot WHERE id = $1`, [s.body.paymentId]); // same value: allowed
    const legacy = await mkPayment(db, (await pending()).orderId, { method_policy_snapshot: null });
    await expect(fx.q(`UPDATE payments SET method_policy_snapshot = '{"v":1,"card":true,"cardCompanies":[],"easyPayProviders":[]}' WHERE id = $1`, [legacy.id])).rejects.toMatchObject({ code: "23001" });
  });

  it("PSN-02 the DB CHECK refuses malformed snapshots (wrong version / keys / types)", async () => {
    const o = await pending();
    for (const bad of [{ v: 2, card: true, cardCompanies: [], easyPayProviders: [] }, { v: 1, card: true, cardCompanies: [] }, { v: 1, card: "y", cardCompanies: [], easyPayProviders: [] }, { v: 1, card: true, cardCompanies: [], easyPayProviders: [], x: 1 }, [1]])
      await expect(mkPayment(db, o.orderId, { method_policy_snapshot: JSON.stringify(bad) })).rejects.toMatchObject({ code: "23514" });
  });

  it("PSN-03 a method disabled after start: the attempt is still judged by its start-time policy → sold", async () => {
    const c = await confirming(config(["SHINHAN"]));
    // "today" the configuration would allow nothing; Tx2 never reads it — only the snapshot and the caller's MIDs
    expect((await confirmSale(fx.txDeps(), { provider: "MOCK", approved: approved(c), source: "RETURN" }, { expectedMerchantIds: [MID], allowList: { card: false, cardCompanies: [], easyPayProviders: [] } } as never)).kind).toBe("sold");
  });

  it("PSN-04 a method enabled after start is NOT applied retroactively: card outside the snapshot → EXCESS + REVIEW_REQUIRED + DISALLOWED_METHOD", async () => {
    const c = await confirming(config(["SHINHAN"]));
    const r = await sale(approved(c, "KOOKMIN")); // CALLER claims KOOKMIN is allowed — ignored
    expect(r).toMatchObject({ kind: "review", reasons: ["DISALLOWED_METHOD"] });
    expect((await cases(c.orderId)).map((x: Record<string, unknown>) => `${x.case_type}:${x.severity}`)).toEqual(["DISALLOWED_METHOD:CRITICAL"]);
    expect((await cases(c.orderId))[0].detail).toMatchObject({ policySnapshot: "ok" });
  });

  it("PSN-05 attempts started at different times keep their own policy", async () => {
    const a = await confirming(config(["SHINHAN"]));
    const b = await confirming(config(["KOOKMIN"]));
    expect((await sale(approved(a, "KOOKMIN"))).kind).toBe("review");
    expect((await sale(approved(b, "KOOKMIN"))).kind).toBe("sold");
  });

  it("PSN-06 an idempotent replay keeps the original snapshot (no new attempt, no rewrite) even if the configuration changed", async () => {
    const o = await pending();
    const key = randomUUID();
    const first = await start(o.p, o.orderId, config(["SHINHAN"]), "CARD", key);
    const replay = await start(o.p, o.orderId, config(["KOOKMIN"]), "CARD", key);
    expect(replay).toMatchObject({ replayed: true, body: first.body });
    expect((await fx.q(`SELECT count(*)::int AS n FROM payments WHERE order_id = $1`, [o.orderId]))[0].n).toBe(1);
    expect(await snapshotOfRow(first.body.paymentId)).toMatchObject({ cardCompanies: ["SHINHAN"] });
    const second = await start(o.p, o.orderId, config(["KOOKMIN"]), "CARD"); // a NEW key = a new attempt with the new policy
    expect(await snapshotOfRow(second.body.paymentId)).toMatchObject({ cardCompanies: ["KOOKMIN"] });
  });

  it("PSN-07 a missing snapshot (legacy NULL row) → fail-closed: nothing allowed → EXCESS + REVIEW_REQUIRED + DISALLOWED_METHOD (CRITICAL, policySnapshot missing), no sale", async () => {
    quiet();
    const o = await pending();
    const pay = await mkPayment(db, o.orderId, { requested_amount: o.total, method_policy_snapshot: null });
    const key = `pk_${randomUUID().replace(/-/g, "")}`;
    await enterConfirm(fx.txDeps(), { provider: "MOCK", merchantPaymentRef: pay.merchant_payment_ref as string, providerPaymentId: key, amount: o.total });
    const r = await sale(approved({ ref: pay.merchant_payment_ref as string, key, total: o.total }));
    expect(r).toMatchObject({ kind: "review", reasons: ["DISALLOWED_METHOD"] });
    const [cs] = await cases(o.orderId);
    expect(cs).toMatchObject({ case_type: "DISALLOWED_METHOD", severity: "CRITICAL", detail: { policySnapshot: "missing" } });
    expect((await fx.q(`SELECT status FROM orders WHERE id = $1`, [o.orderId]))[0].status).toBe("REVIEW_REQUIRED");
  });

  it("PSN-08 EXCESS paths do not depend on the snapshot: a late approval of a FAILED legacy attempt is still recorded as EXCESS", async () => {
    quiet();
    const o = await pending();
    const pay = await mkPayment(db, o.orderId, { requested_amount: o.total, method_policy_snapshot: null });
    const key = `pk_${randomUUID().replace(/-/g, "")}`;
    await enterConfirm(fx.txDeps(), { provider: "MOCK", merchantPaymentRef: pay.merchant_payment_ref as string, providerPaymentId: key, amount: o.total });
    expect((await applyPaymentFailure(fx.txDeps(), { paymentId: pay.id as string, evidence: { kind: "PROVIDER_DECLINED", code: "REJECT_CARD_PAYMENT" }, source: "RETURN" })).kind).toBe("failed");
    const r = await applyApproval(fx.txDeps(), { provider: "MOCK", approved: approved({ ref: pay.merchant_payment_ref as string, key, total: o.total }), source: "PG_REQUERY" }, CALLER);
    expect(r).toMatchObject({ kind: "settled", path: "PENDING_REVIEW" });
  });

  it("PSN-09 REVIEW path with a valid snapshot keeps its own reasons (amount mismatch) and records policySnapshot ok", async () => {
    const c = await confirming(config(["SHINHAN"]));
    const r = await sale(approved(c, "SHINHAN", { approvedAmount: BigInt(1) }));
    expect(r).toMatchObject({ kind: "review", reasons: ["AMOUNT_MISMATCH"] });
    expect((await cases(c.orderId))[0]).toMatchObject({ case_type: "AMOUNT_MISMATCH", severity: "CRITICAL", detail: { policySnapshot: "ok" } });
  });
});
