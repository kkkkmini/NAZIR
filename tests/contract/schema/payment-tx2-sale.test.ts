/**
 * TX2S-01~TX2S-20 (Step 6 unit 3c checkpoint B) — the normal sale Tx2 against a REAL PostgreSQL 16 through the Prisma
 * adapter and the Step 5 runner. Orders go through the real createOrder → Tx1 (→ Tx3), and Step 5 expiry / cancel run
 * for real. The merchant id allowlist is injected explicitly (no real MID anywhere).
 */
import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { PrismaClient } from "../../../src/generated/prisma/client";
import { runExpiryBatch } from "../../../src/server/booking/expiry-job";
import { cancelOrder, expireOrder } from "../../../src/server/booking/order-lifecycle";
import { loadDbPoolConfig } from "../../../src/server/config/db-pool-config";
import { buildPgPoolConfig } from "../../../src/server/db/pg-adapter";
import { sha256Hex } from "../../../src/server/lib/crypto/hmac";
import type { NormalizedApprovedPayment } from "../../../src/server/payments/providers/types";
import { TICKET_NUMBER } from "../../../src/server/payments/records";
import type { ApprovalPolicy } from "../../../src/server/payments/state-machine";
import { enterConfirm } from "../../../src/server/payments/tx1";
import { applyApproval, confirmSale, type SaleInput } from "../../../src/server/payments/tx2-sale";
import { markConfirmUnknown } from "../../../src/server/payments/tx3";
import { bookingFixtures, type BookingPerson, type BookingWorld } from "./helpers/booking";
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
const quiet = () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
};
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const key = () => `pk_${randomUUID().replace(/-/g, "")}`;

/** Injected test configuration — not a real merchant id. */
const MID = "test_mid_sale";
const POLICY: ApprovalPolicy = { allowList: { card: true, cardCompanies: ["SHINHAN"], easyPayProviders: ["TOSSPAY"] }, expectedMerchantIds: ["test_mid_other", MID] };

interface Confirming {
  w: BookingWorld;
  p: BookingPerson;
  orderId: string;
  total: bigint;
  seats: string[];
  paymentId: string;
  ref: string;
  key: string;
}
async function confirming(seats = 1, o: { unknown?: boolean; method?: "CARD" | "EASY_PAY"; legacy?: boolean } = {}): Promise<Confirming> {
  const w = await fx.world();
  const p = await fx.person();
  const r = await fx.createFor(p, w, w.seats.slice(0, seats));
  const orderId = r.body.orderId as string;
  const total = BigInt(r.body.totalAmount as number);
  const pay = await mkPayment(db, orderId, { requested_amount: total, method_type: o.method ?? "CARD", ...(o.legacy ? { method_policy_snapshot: null } : {}) });
  const k = key();
  expect((await enterConfirm(fx.txDeps(), { provider: "MOCK", merchantPaymentRef: pay.merchant_payment_ref as string, providerPaymentId: k, amount: total })).kind).toBe("confirming");
  if (o.unknown) {
    await fx.q(`UPDATE orders SET confirm_protected_until = clock_timestamp() - interval '1 millisecond' WHERE id = $1`, [orderId]);
    expect((await markConfirmUnknown(fx.txDeps(), orderId)).kind).toBe("unknown");
  }
  return { w, p, orderId, total, seats: w.seats.slice(0, seats), paymentId: pay.id as string, ref: pay.merchant_payment_ref as string, key: k };
}
function approvedFor(c: { ref: string; key: string; total: bigint }, o: Partial<NormalizedApprovedPayment> = {}): NormalizedApprovedPayment {
  return {
    providerPaymentId: c.key,
    merchantPaymentRef: c.ref,
    merchantId: MID,
    approvedAmount: c.total,
    currency: "KRW",
    approvedAt: new Date("2026-11-28T09:00:00.000Z"),
    pgTransactionId: `txn_${randomUUID().replace(/-/g, "")}`,
    methodType: "CARD",
    methodRaw: "카드",
    cardCompany: "SHINHAN",
    easyPayProvider: null,
    unmapped: [],
    ...o,
  };
}
const input = (a: NormalizedApprovedPayment, source: SaleInput["source"] = "RETURN"): SaleInput => ({ provider: "MOCK", approved: a, source });
const sale = (a: NormalizedApprovedPayment, source: SaleInput["source"] = "RETURN", policy = POLICY) => confirmSale(fx.txDeps(), input(a, source), policy);

async function full(orderId: string) {
  const [o] = await fx.q(
    `SELECT o.status, o.closed_at, o.paid_at, o.confirmed_payment_id, o.confirm_protected_until,
            (SELECT counted_seats FROM purchase_quotas q WHERE q.identity_subject_id = o.identity_subject_id AND q.show_session_id = o.show_session_id) AS counted,
            (SELECT json_agg(json_build_object('id', p.id, 'status', p.status, 'role', p.role, 'key', p.provider_payment_id, 'txn', p.pg_transaction_id, 'approved', p.approved_amount, 'at', p.approved_at) ORDER BY p.created_at, p.id) FROM payments p WHERE p.order_id = o.id) AS payments,
            (SELECT array_agg(h.status ORDER BY h.session_seat_id) FROM seat_holds h WHERE h.order_id = o.id) AS holds,
            (SELECT array_agg(s.status || ':' || COALESCE(s.sold_order_item_id::text, '-') ORDER BY s.id) FROM session_seats s JOIN order_items i ON i.session_seat_id = s.id WHERE i.order_id = o.id) AS seats,
            (SELECT json_agg(json_build_object('number', t.ticket_number, 'item', t.order_item_id, 'seat', t.session_seat_id, 'status', t.status) ORDER BY t.order_item_id) FROM tickets t JOIN order_items i ON i.id = t.order_item_id WHERE i.order_id = o.id) AS tickets,
            (SELECT array_agg(l.from_status || '>' || l.to_status || ':' || l.source ORDER BY l.created_at, l.id) FROM order_status_logs l WHERE l.order_id = o.id) AS order_logs,
            (SELECT array_agg(l.from_status || '>' || l.to_status || ':' || l.source ORDER BY l.created_at, l.id) FROM payment_status_logs l JOIN payments p ON p.id = l.payment_id WHERE p.order_id = o.id) AS payment_logs,
            (SELECT array_agg(l.from_status || '>' || l.to_status || ':' || l.actor_type ORDER BY l.session_seat_id) FROM seat_status_logs l JOIN order_items i ON i.id = l.order_item_id WHERE i.order_id = o.id) AS seat_logs,
            (SELECT array_agg(r.case_type || ':' || r.severity || ':' || r.status || ':' || r.dedupe_key ORDER BY r.case_type) FROM review_cases r WHERE r.order_id = o.id) AS cases,
            (SELECT array_agg(e.event_type || ':' || e.aggregate_version ORDER BY e.aggregate_version) FROM outbox_events e WHERE e.aggregate_id = o.id) AS outbox
       FROM orders o WHERE o.id = $1`,
    [orderId],
  );
  return o;
}
const paymentRow = async (id: string) => (await fx.q(`SELECT * FROM payments WHERE id = $1`, [id]))[0];

function expectSold(s: Row, c: Confirming, n: number) {
  expect(s).toMatchObject({ status: "PAID", confirmed_payment_id: c.paymentId, counted: n, holds: Array(n).fill("CONVERTED") });
  expect(s.paid_at).not.toBeNull();
  expect(s.closed_at).not.toBeNull();
  expect(s.seats.every((x: string) => x.startsWith("SOLD:"))).toBe(true);
  expect(s.tickets).toHaveLength(n);
  for (const t of s.tickets) {
    expect(t.number).toMatch(TICKET_NUMBER);
    expect(t.status).toBe("ISSUED");
  }
  expect(new Set(s.tickets.map((t: Row) => t.number)).size).toBe(n);
  expect(s.seat_logs).toEqual(Array(n).fill("AVAILABLE>SOLD:SYSTEM"));
  expect(s.outbox.at(-1)).toMatch(/^ORDER_PAID:/);
}
/** Nothing of a sale: holds CONFIRMING, seats AVAILABLE, no ticket, no PAID. */
function expectProtectedUnsold(s: Row, n: number) {
  expect(s.holds).toEqual(Array(n).fill("CONFIRMING"));
  expect(s.seats.every((x: string) => x.startsWith("AVAILABLE:-"))).toBe(true);
  expect(s.tickets).toBeNull();
  expect(s.confirmed_payment_id).toBeNull();
  expect(s.counted).toBe(n);
}

async function lockWaiters(): Promise<number> {
  const [r] = await fx.q<{ n: number }>(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`);
  return r.n;
}
async function untilWaiters(n: number): Promise<void> {
  for (let i = 0; i < 500; i++) {
    if ((await lockWaiters()) >= n) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`expected ${n} lock waiters`);
}
async function withFailingTrigger<T>(table: string, when: "BEFORE INSERT" | "DEFERRED", run: () => Promise<T>): Promise<T> {
  const fn = `tx2s_fail_${randomUUID().replace(/-/g, "")}`;
  await fx.q(`CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected failure' USING ERRCODE = 'check_violation'; END; $$`);
  if (when === "DEFERRED") await fx.q(`CREATE CONSTRAINT TRIGGER ${fn} AFTER INSERT ON ${table} DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ${fn}()`);
  else await fx.q(`CREATE TRIGGER ${fn} BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION ${fn}()`);
  try {
    return await run();
  } finally {
    await fx.q(`DROP TRIGGER ${fn} ON ${table}`);
    await fx.q(`DROP FUNCTION ${fn}()`);
  }
}

describe("TX2S normal sale", () => {
  it("honors the attempt snapshot when the current method policy changes", async () => {
    const c = await confirming();
    const current = { ...POLICY, allowList: { card: false, cardCompanies: [], easyPayProviders: [] } };
    expect((await sale(approvedFor(c), "RETURN", current)).kind).toBe("sold");
  });

  it("keeps a legacy approval without a snapshot in review", async () => {
    const c = await confirming(1, { legacy: true });
    expect(await sale(approvedFor(c))).toMatchObject({ kind: "review", reasons: ["DISALLOWED_METHOD"] });
    const state = await full(c.orderId);
    expectProtectedUnsold(state, 1);
    expect(state.payments[0]).toMatchObject({ status: "SUCCEEDED", role: "EXCESS" });
    expect(state.cases).toEqual([`DISALLOWED_METHOD:CRITICAL:OPEN:payment:${c.paymentId}`]);
  });

  it("TX2S-01 single seat: seat SOLD (owner = item), hold CONVERTED, payment PRIMARY with all evidence, order PAID, one NZR ticket, logs, ORDER_PAID, counter kept", async () => {
    const c = await confirming(1);
    const before = await full(c.orderId);
    const a = approvedFor(c);
    const r = await sale(a, "RETURN");
    expect(r).toMatchObject({ kind: "sold", orderId: c.orderId, paymentId: c.paymentId });
    const s = await full(c.orderId);
    expectSold(s, c, 1);
    const p = await paymentRow(c.paymentId);
    expect(p).toMatchObject({ status: "SUCCEEDED", role: "PRIMARY", approved_amount: c.total.toString(), pg_transaction_id: a.pgTransactionId, provider_payment_id: c.key, method_type: "CARD", card_company: "SHINHAN", provider_method_raw: "카드" });
    expect((p.approved_at as Date).toISOString()).toBe(a.approvedAt!.toISOString());
    expect(s.order_logs).toEqual([...before.order_logs, "PAYMENT_CONFIRMING>PAID:RETURN"]);
    expect(s.payment_logs).toEqual([...before.payment_logs, "CONFIRMING>SUCCEEDED:RETURN"]);
    expect(s.outbox).toEqual([...before.outbox, `ORDER_PAID:${before.outbox.length + 1}`]);
    const [ev] = await fx.q(`SELECT payload FROM outbox_events WHERE aggregate_id = $1 AND event_type = 'ORDER_PAID'`, [c.orderId]);
    expect(ev.payload).toEqual({ orderNumber: expect.stringMatching(/^NZ-/), status: "PAID", seatCount: 1, totalAmount: Number(c.total), paidAt: (s.paid_at as Date).toISOString() });
    expect(s.cases).toBeNull();
    const [t] = await fx.q(`SELECT t.session_seat_id, s.sold_order_item_id = t.order_item_id AS owner FROM tickets t JOIN session_seats s ON s.id = t.session_seat_id JOIN order_items i ON i.id = t.order_item_id WHERE i.order_id = $1`, [c.orderId]);
    expect(t.owner).toBe(true);
  });

  it("TX2S-02 four seats in one commit; PAYMENT_UNKNOWN (after Tx3) sells the same way", async () => {
    const c = await confirming(4);
    expect((await sale(approvedFor(c), "WEBHOOK")).kind).toBe("sold");
    expectSold(await full(c.orderId), c, 4);
    const u = await confirming(2, { unknown: true });
    expect((await sale(approvedFor(u), "PG_REQUERY")).kind).toBe("sold");
    const s = await full(u.orderId);
    expectSold(s, u, 2);
    expect(s.order_logs.at(-1)).toBe("PAYMENT_UNKNOWN>PAID:PG_REQUERY");
  });

  it("TX2S-03 the same approval ten times concurrently (return + webhook + requery): one sale, nine already_applied, tickets = seats, one ORDER_PAID", async () => {
    const c = await confirming(3);
    const a = approvedFor(c);
    const res = await Promise.all(Array.from({ length: 10 }, (_, k) => sale(a, (["RETURN", "WEBHOOK", "PG_REQUERY"] as const)[k % 3])));
    expect(res.filter((r) => r.kind === "sold")).toHaveLength(1);
    expect(res.filter((r) => r.kind === "already_applied")).toHaveLength(9);
    const s = await full(c.orderId);
    expectSold(s, c, 3);
    expect(s.outbox.filter((e: string) => e.startsWith("ORDER_PAID"))).toHaveLength(1);
    expect(s.payment_logs.filter((l: string) => l.startsWith("CONFIRMING>SUCCEEDED"))).toHaveLength(1);
    // and again later: still a no-op
    expect(await sale(a)).toEqual({ kind: "already_applied", orderId: c.orderId, paymentId: c.paymentId });
    expect(await full(c.orderId)).toEqual(s);
  });

  it("TX2S-04 browser return and requery queued on the quota lock in two real connections: one sale, the other already_applied", async () => {
    const c = await confirming(2);
    const a = approvedFor(c);
    const holder = await db.pool.connect();
    await holder.query("BEGIN");
    await holder.query(`SELECT 1 FROM purchase_quotas WHERE identity_subject_id = $1 AND show_session_id = $2 FOR UPDATE`, [c.p.subjectId, c.w.sessionId]);
    const r1 = sale(a, "RETURN");
    await untilWaiters(1);
    const r2 = sale(a, "PG_REQUERY");
    await untilWaiters(2);
    await holder.query("ROLLBACK");
    holder.release();
    const res = await Promise.all([r1, r2]);
    expect(res.map((x) => x.kind)).toEqual(["sold", "already_applied"]);
    expectSold(await full(c.orderId), c, 2);
  });

  it("TX2S-05 two attempts of one order compete (current CONFIRMING sells, an older FAILED one is approved too): exactly one PRIMARY, the other EXCESS, tickets = seats", async () => {
    for (let round = 0; round < 3; round++) {
      const w = await fx.world();
      const p = await fx.person();
      const r = await fx.createFor(p, w, w.seats.slice(0, 2));
      const orderId = r.body.orderId as string;
      const total = BigInt(r.body.totalAmount as number);
      const old = await mkPayment(db, orderId, { status: "FAILED", requested_amount: total, provider_payment_id: key(), failed_at: new Date() });
      const cur = await mkPayment(db, orderId, { requested_amount: total });
      const k = key();
      await enterConfirm(fx.txDeps(), { provider: "MOCK", merchantPaymentRef: cur.merchant_payment_ref as string, providerPaymentId: k, amount: total });
      const res = await Promise.all([
        applyApproval(fx.txDeps(), input(approvedFor({ ref: cur.merchant_payment_ref as string, key: k, total })), POLICY),
        applyApproval(fx.txDeps(), input(approvedFor({ ref: old.merchant_payment_ref as string, key: old.provider_payment_id as string, total }), "WEBHOOK"), POLICY),
      ]);
      expect(res[0].kind).toBe("sold");
      expect(res[1]).toMatchObject({ kind: "settled" });
      expect(["ADDITIONAL_EXCESS", "PAID_EXTRA"]).toContain((res[1] as { path: string }).path);
      const s = await full(orderId);
      expect(s.status).toBe("PAID");
      expect(s.payments.map((x: Row) => `${x.status}/${x.role}`).sort()).toEqual(["SUCCEEDED/EXCESS", "SUCCEEDED/PRIMARY"]);
      expect(s.tickets).toHaveLength(2);
      expect(s.cases).toEqual([`EXCESS_PAYMENT:CRITICAL:OPEN:payment:${old.id}`]);
    }
  });
});

describe("TX2S not sellable → review / refusal (never PRIMARY, never a ticket)", () => {
  it("TX2S-06 one of three seats not sellable (BLOCKED under the hold): no partial sale — EXCESS, REVIEW_REQUIRED, holds CONFIRMING, UNFULFILLABLE_APPROVAL CRITICAL", async () => {
    const c = await confirming(3);
    await fx.q(`UPDATE session_seats SET status = 'BLOCKED' WHERE id = $1`, [c.seats[1]]);
    const r = await sale(approvedFor(c));
    expect(r).toMatchObject({ kind: "review", reasons: ["UNFULFILLABLE"] });
    const s = await full(c.orderId);
    expect(s).toMatchObject({ status: "REVIEW_REQUIRED", holds: ["CONFIRMING", "CONFIRMING", "CONFIRMING"], tickets: null, confirmed_payment_id: null, counted: 3 });
    expect(s.seats.filter((x: string) => x.startsWith("SOLD"))).toEqual([]);
    expect(s.payments[0]).toMatchObject({ status: "SUCCEEDED", role: "EXCESS" });
    expect(s.cases).toEqual([`UNFULFILLABLE_APPROVAL:CRITICAL:OPEN:payment:${c.paymentId}`]);
    expect(s.outbox.slice(-2)).toEqual([expect.stringMatching(/^ORDER_PAYMENT_EXCESS:/), expect.stringMatching(/^ORDER_REVIEW_REQUIRED:/)]);
  });

  it("TX2S-07 M4 / H3: no PG transaction id, or no mId → EXCESS + REVIEW_REQUIRED + APPROVAL_EVIDENCE_INCOMPLETE (fixed codes); no sale", async () => {
    for (const [o, gaps] of [
      [{ pgTransactionId: null, unmapped: [{ field: "pgTransactionId", reason: "missing" }] }, ["pgTransactionId:missing"]],
      [{ merchantId: null, unmapped: [{ field: "merchantId", reason: "missing" }] }, ["merchantId:missing"]],
    ] as const) {
      const c = await confirming(1);
      expect(await sale(approvedFor(c, o as unknown as Partial<NormalizedApprovedPayment>))).toMatchObject({ kind: "review", reasons: ["EVIDENCE_INCOMPLETE"] });
      const s = await full(c.orderId);
      expect(s.status).toBe("REVIEW_REQUIRED");
      expectProtectedUnsold(s, 1);
      expect(s.cases).toEqual([`APPROVAL_EVIDENCE_INCOMPLETE:CRITICAL:OPEN:payment:${c.paymentId}`]);
      const [d] = await fx.q(`SELECT detail FROM review_cases WHERE payment_id = $1`, [c.paymentId]);
      expect(d.detail).toEqual({ gaps, recorded: true, path: "NORMAL_REVIEW" });
    }
  });

  it("TX2S-08 amount mismatch / M3 method mismatch / disallowed issuer → EXCESS + REVIEW_REQUIRED + CRITICAL case (Unit 3d severities)", async () => {
    for (const [o, reason, type] of [
      [{ approvedAmount: BigInt(1) }, "AMOUNT_MISMATCH", "AMOUNT_MISMATCH"],
      [{ methodType: "EASY_PAY", methodRaw: "간편결제", cardCompany: null, easyPayProvider: "TOSSPAY" }, "METHOD_MISMATCH", "DISALLOWED_METHOD"],
      [{ cardCompany: "HYUNDAI" }, "DISALLOWED_METHOD", "DISALLOWED_METHOD"],
    ] as const) {
      const c = await confirming(1);
      const r = await sale(approvedFor(c, o as Partial<NormalizedApprovedPayment>));
      expect(r).toMatchObject({ kind: "review", reasons: [reason], reviewCases: [{ type, created: true }] });
      const s = await full(c.orderId);
      expect(s.status).toBe("REVIEW_REQUIRED");
      expectProtectedUnsold(s, 1);
      expect(s.payments[0]).toMatchObject({ status: "SUCCEEDED", role: "EXCESS" });
      expect(s.cases).toEqual([`${type}:CRITICAL:OPEN:payment:${c.paymentId}`]);
      expect(s.outbox.at(-1)).toMatch(/^ORDER_REVIEW_REQUIRED:/);
    }
  });

  it("TX2S-09 H2: allowlist empty → refused, NOTHING written (payment still CONFIRMING, seats protected); the right merchant then sells", async () => {
    quiet();
    const c = await confirming(1);
    const before = await full(c.orderId);
    expect(await sale(approvedFor(c), "RETURN", { ...POLICY, expectedMerchantIds: [] })).toMatchObject({ kind: "refused", reason: "MERCHANT_ID_UNVERIFIED", detail: "unconfigured" });
    expect(await applyApproval(fx.txDeps(), input(approvedFor(c, { approvedAt: null })), { ...POLICY, expectedMerchantIds: [] })).toMatchObject({ kind: "refused", reason: "MERCHANT_ID_UNVERIFIED" });
    expect(await full(c.orderId)).toEqual(before);
    expect((await sale(approvedFor(c))).kind).toBe("sold");
  });

  it("TX2S-10 H3 unrecordable (approvedAt unreadable): only APPROVAL_EVIDENCE_INCOMPLETE; payment / order / holds / outbox unchanged; Tx3 still works; a later complete approval sells", async () => {
    const c = await confirming(1);
    const before = await full(c.orderId);
    const bad = approvedFor(c, { approvedAt: null, unmapped: [{ field: "approvedAt", reason: "invalid_format" }] });
    expect(await sale(bad)).toMatchObject({ kind: "evidence_incomplete", gaps: ["approvedAt:invalid_format"], reviewCase: { type: "APPROVAL_EVIDENCE_INCOMPLETE", created: true } });
    expect(await sale(bad, "WEBHOOK")).toMatchObject({ kind: "evidence_incomplete", reviewCase: { created: false } });
    const s = await full(c.orderId);
    expect({ ...s, cases: null }).toEqual({ ...before, cases: null });
    expect(s.cases).toEqual([`APPROVAL_EVIDENCE_INCOMPLETE:CRITICAL:OPEN:payment:${c.paymentId}`]);
    await fx.q(`UPDATE orders SET confirm_protected_until = clock_timestamp() - interval '1 millisecond' WHERE id = $1`, [c.orderId]);
    expect((await markConfirmUnknown(fx.txDeps(), c.orderId)).kind).toBe("unknown");
    expect((await sale(approvedFor(c), "PG_REQUERY")).kind).toBe("sold");
  });

  it("TX2S-11 an UNKNOWN payment of an order already REVIEW_REQUIRED: never sold — confirmSale hands it over, applyApproval records it as EXCESS (Unit 3d, TX2E-31)", async () => {
    const c = await confirming(1, { unknown: true });
    await fx.q(`UPDATE orders SET status = 'REVIEW_REQUIRED' WHERE id = $1`, [c.orderId]); // as after an earlier late approval / escalation
    const before = await full(c.orderId);
    expect(await sale(approvedFor(c))).toMatchObject({ kind: "refused", reason: "PAYMENT_STATE_NOT_APPROVABLE", detail: "excess_path" });
    expect(await full(c.orderId)).toEqual(before);
    expect(await applyApproval(fx.txDeps(), input(approvedFor(c)), POLICY)).toMatchObject({ kind: "settled", path: "REVIEW_IN_FLIGHT" });
    const s = await full(c.orderId);
    expect(s).toMatchObject({ status: "REVIEW_REQUIRED", tickets: null, confirmed_payment_id: null, holds: ["CONFIRMING"] });
    expect(s.payments[0]).toMatchObject({ status: "SUCCEEDED", role: "EXCESS" });
  });

  it("TX2S-12 wrong payment key / reference, other provider, key conflict, malformed input: refused, nothing written", async () => {
    quiet();
    const c = await confirming(1);
    const other = await confirming(1);
    const before = await full(c.orderId);
    expect(await sale(approvedFor(c, { providerPaymentId: key() }))).toMatchObject({ kind: "refused", reason: "WRONG_PAYMENT" });
    expect(await confirmSale(fx.txDeps(), { provider: "TOSS", approved: approvedFor(c), source: "RETURN" }, POLICY)).toMatchObject({ kind: "refused", reason: "PROVIDER_MISMATCH" });
    expect(await sale(approvedFor(c, { merchantPaymentRef: `ref_${randomUUID()}` }))).toMatchObject({ kind: "refused", reason: "PAYMENT_NOT_FOUND" });
    expect(await sale(approvedFor(c, { approvedAmount: BigInt(0) }))).toMatchObject({ kind: "refused", reason: "INVALID_INPUT" });
    const txn = `txn_${randomUUID()}`;
    expect((await sale(approvedFor(other, { pgTransactionId: txn }))).kind).toBe("sold");
    expect(await sale(approvedFor(c, { pgTransactionId: txn }))).toMatchObject({ kind: "refused", reason: "KEY_CONFLICT" });
    expect(await full(c.orderId)).toEqual(before);
  });
});

describe("TX2S atomicity", () => {
  it("TX2S-13 a failing ticket INSERT, a failing outbox INSERT, or a failing seat log rolls back the whole sale; a retry sells", async () => {
    quiet();
    for (const table of ["tickets", "outbox_events", "seat_status_logs"]) {
      const c = await confirming(2);
      const before = await full(c.orderId);
      const pb = await paymentRow(c.paymentId);
      await withFailingTrigger(table, "BEFORE INSERT", async () => {
        await expect(sale(approvedFor(c))).rejects.toThrow();
      });
      expect(await full(c.orderId)).toEqual(before);
      expect(await paymentRow(c.paymentId)).toEqual(pb);
      expect((await sale(approvedFor(c))).kind).toBe("sold");
      expectSold(await full(c.orderId), c, 2);
    }
  });

  it("TX2S-14 a deferred constraint trigger failing at COMMIT rolls back the whole sale (no ticket, no SOLD seat)", async () => {
    quiet();
    const c = await confirming(2);
    const before = await full(c.orderId);
    await withFailingTrigger("tickets", "DEFERRED", async () => {
      await expect(sale(approvedFor(c))).rejects.toThrow();
    });
    expect(await full(c.orderId)).toEqual(before);
    expect((await sale(approvedFor(c))).kind).toBe("sold");
  });

  it("TX2S-15 the real deferred guards stay in force: a forged second PRIMARY / a live hold on a SOLD seat are refused at COMMIT", async () => {
    const c = await confirming(1);
    await sale(approvedFor(c));
    const x = await db.pool.connect();
    try {
      // a second PRIMARY for the PAID order without confirming it → payments_primary_order_uq / deferred guard
      await x.query("BEGIN");
      await expect(x.query(`INSERT INTO payments (order_id, provider, merchant_payment_ref, status, role, method_type, requested_method_type, requested_amount, approved_amount, approved_at, return_nonce_hash, checkout_expires_at) VALUES ($1, 'MOCK', $2, 'SUCCEEDED', 'PRIMARY', 'CARD', 'CARD', $3, $3, now(), 'x', now())`, [c.orderId, `ref_${randomUUID().slice(0, 20)}`, c.total.toString()])).rejects.toMatchObject({ code: "23505" });
      await x.query("ROLLBACK");
      // the sold seat cannot get a live hold back
      await x.query("BEGIN");
      await expect(x.query(`UPDATE seat_holds SET status = 'CONFIRMING' WHERE order_id = $1`, [c.orderId])).rejects.toMatchObject({ code: "23514" });
      await x.query("ROLLBACK");
    } finally {
      x.release();
    }
    expectSold(await full(c.orderId), c, 1);
  });
});

describe("TX2S with Step 5 and the other Step 6 transactions", () => {
  it("TX2S-16 sale racing expireOrder / cancelOrder / runExpiryBatch on a long-due hold: Step 5 does nothing, the sale completes", async () => {
    quiet();
    const c = await confirming(2);
    await fx.makeDue(c.orderId, 60 * 60_000);
    const res = await Promise.allSettled([
      sale(approvedFor(c)),
      expireOrder(fx.txDeps(), c.orderId),
      expireOrder(fx.txDeps(), c.orderId),
      cancelOrder(fx.txDeps(), c.orderId, { tokenHash: sha256Hex(c.p.token), bindingHash: sha256Hex(c.p.binding) }),
      runExpiryBatch(fx.txDeps(), 500),
    ]);
    expect(res[0]).toMatchObject({ status: "fulfilled", value: { kind: "sold" } });
    for (const x of res.slice(1, 3)) expect(x).toMatchObject({ status: "fulfilled", value: { kind: "not_pending" } });
    expect(res[3]).toMatchObject({ status: "rejected" });
    expectSold(await full(c.orderId), c, 2);
    // and afterwards: a PAID order is never expired or released
    while ((await runExpiryBatch(fx.txDeps(), 500)).scanned > 0);
    expect((await full(c.orderId)).status).toBe("PAID");
  });

  it("TX2S-17 sale racing Tx3 after the protection window (both orders): always PAID with one ticket per seat", async () => {
    for (let round = 0; round < 4; round++) {
      const c = await confirming(1);
      await fx.q(`UPDATE orders SET confirm_protected_until = clock_timestamp() - interval '1 millisecond' WHERE id = $1`, [c.orderId]);
      const [s, t] = await Promise.all([sale(approvedFor(c), "PG_REQUERY"), markConfirmUnknown(fx.txDeps(), c.orderId)]);
      expect(s.kind).toBe("sold");
      expect(["unknown", "not_confirming"]).toContain(t.kind);
      expectSold(await full(c.orderId), c, 1);
    }
  });

  it("TX2S-18 applyApproval routes a FAILED payment to the EXCESS settlement (no regression) and a CONFIRMING one to the sale", async () => {
    const w = await fx.world();
    const p = await fx.person();
    const r = await fx.createFor(p, w, w.seats.slice(0, 1));
    const orderId = r.body.orderId as string;
    const total = BigInt(r.body.totalAmount as number);
    const f = await mkPayment(db, orderId, { status: "FAILED", requested_amount: total, provider_payment_id: key(), failed_at: new Date() });
    expect(await applyApproval(fx.txDeps(), input(approvedFor({ ref: f.merchant_payment_ref as string, key: f.provider_payment_id as string, total }), "WEBHOOK"), POLICY)).toMatchObject({ kind: "settled", path: "PENDING_REVIEW" });
    expect(await confirmSale(fx.txDeps(), input(approvedFor({ ref: f.merchant_payment_ref as string, key: f.provider_payment_id as string, total })), POLICY)).toMatchObject({ kind: "already_applied" });
    const c = await confirming(1);
    expect((await applyApproval(fx.txDeps(), input(approvedFor(c)), POLICY)).kind).toBe("sold");
  });

  it("TX2S-19 an existing OPEN / IN_PROGRESS case for the payment is reused; a RESOLVED one does not block", async () => {
    for (const st of ["OPEN", "IN_PROGRESS", "RESOLVED"]) {
      const c = await confirming(1);
      const [pre] = await fx.q(
        `INSERT INTO review_cases (case_type, severity, status, order_id, payment_id, dedupe_key, resolved_at) VALUES ('APPROVAL_EVIDENCE_INCOMPLETE', 'CRITICAL', $3, $1, $2, $4, $5) RETURNING id`,
        [c.orderId, c.paymentId, st, `payment:${c.paymentId}`, st === "RESOLVED" ? new Date() : null],
      );
      const r = await sale(approvedFor(c, { pgTransactionId: null }));
      expect(r).toMatchObject({ kind: "review" });
      const rc = (r as { reviewCases: { id: string; created: boolean }[] }).reviewCases[0];
      if (st === "RESOLVED") expect(rc.created).toBe(true);
      else expect(rc).toMatchObject({ id: pre.id, created: false });
    }
  });

  it("TX2S-20 lock order: while a sale waits on the quota row it holds no order / payment / seat / hold lock", async () => {
    const c = await confirming(2);
    const holder = await db.pool.connect();
    await holder.query("BEGIN");
    await holder.query(`SELECT 1 FROM purchase_quotas WHERE identity_subject_id = $1 AND show_session_id = $2 FOR UPDATE`, [c.p.subjectId, c.w.sessionId]);
    const pending = sale(approvedFor(c));
    await untilWaiters(1);
    const probe = await db.pool.connect();
    try {
      await probe.query("BEGIN");
      await probe.query(`SELECT 1 FROM orders WHERE id = $1 FOR UPDATE NOWAIT`, [c.orderId]);
      await probe.query(`SELECT 1 FROM payments WHERE order_id = $1 FOR UPDATE NOWAIT`, [c.orderId]);
      await probe.query(`SELECT 1 FROM session_seats WHERE id = ANY($1::uuid[]) FOR UPDATE NOWAIT`, [c.seats]);
      await probe.query(`SELECT 1 FROM seat_holds WHERE order_id = $1 FOR UPDATE NOWAIT`, [c.orderId]);
    } finally {
      await probe.query("ROLLBACK");
      probe.release();
    }
    await holder.query("ROLLBACK");
    holder.release();
    expect((await pending).kind).toBe("sold");
  });

  it("TX2S-21 the sale locks the seats (§13.2 step 5): a seat writer that holds a seat first and BLOCKs it is seen after its commit → UNFULFILLABLE review, no partial sale", async () => {
    const c = await confirming(2);
    const writer = await db.pool.connect();
    try {
      await writer.query("BEGIN");
      await writer.query(`SELECT 1 FROM session_seats WHERE id = $1 FOR UPDATE`, [[...c.seats].sort()[1]]);
      const pending = sale(approvedFor(c));
      await untilWaiters(1); // the sale waits on the seat row (it already holds quota, order and payment)
      await writer.query(`UPDATE session_seats SET status = 'BLOCKED', updated_at = now() WHERE id = $1`, [[...c.seats].sort()[1]]);
      await writer.query("COMMIT");
      expect(await pending).toMatchObject({ kind: "review", reasons: ["UNFULFILLABLE"] });
    } finally {
      writer.release();
    }
    const s = await full(c.orderId);
    expect(s).toMatchObject({ status: "REVIEW_REQUIRED", holds: ["CONFIRMING", "CONFIRMING"], tickets: null });
    expect(s.seats.filter((x: string) => x.startsWith("SOLD"))).toEqual([]);
  });

  it("TX2S-22 Unit 3d MID mismatch on the normal path: recorded as EXCESS (never PRIMARY), REVIEW_REQUIRED, holds CONFIRMING, no seat SOLD, no ticket, MERCHANT_ID_MISMATCH CRITICAL with the reported mId; with a second problem both cases are written", async () => {
    const c = await confirming(2);
    const a = approvedFor(c, { merchantId: "foreign_mid" });
    expect(await sale(a, "WEBHOOK")).toMatchObject({ kind: "review", reasons: ["MERCHANT_ID_MISMATCH"], reviewCases: [{ type: "MERCHANT_ID_MISMATCH", created: true }] });
    const s = await full(c.orderId);
    expect(s.status).toBe("REVIEW_REQUIRED");
    expectProtectedUnsold(s, 2);
    expect(await paymentRow(c.paymentId)).toMatchObject({ status: "SUCCEEDED", role: "EXCESS", pg_transaction_id: a.pgTransactionId });
    expect(s.cases).toEqual([`MERCHANT_ID_MISMATCH:CRITICAL:OPEN:payment:${c.paymentId}`]);
    const [d] = await fx.q(`SELECT detail FROM review_cases WHERE payment_id = $1`, [c.paymentId]);
    expect(d.detail).toMatchObject({ reasons: ["MERCHANT_ID_MISMATCH"], path: "NORMAL_REVIEW" });
    expect(s.outbox.slice(-2)).toEqual([expect.stringMatching(/^ORDER_PAYMENT_EXCESS:/), expect.stringMatching(/^ORDER_REVIEW_REQUIRED:/)]);
    // repeated notification: no-op, nothing duplicated
    expect(await sale(a)).toMatchObject({ kind: "already_applied" });
    expect(await full(c.orderId)).toEqual(s);

    const m = await confirming(1);
    expect(await sale(approvedFor(m, { merchantId: "foreign_mid", approvedAmount: BigInt(7) }))).toMatchObject({ kind: "review", reasons: ["AMOUNT_MISMATCH", "MERCHANT_ID_MISMATCH"] });
    expect((await full(m.orderId)).cases).toEqual([`AMOUNT_MISMATCH:CRITICAL:OPEN:payment:${m.paymentId}`, `MERCHANT_ID_MISMATCH:CRITICAL:OPEN:payment:${m.paymentId}`]);
  });

  it("TX2S-23 the same MID-mismatch approval from two real connections queued on the quota lock: one review write, one already_applied — one case, one pair of events", async () => {
    const c = await confirming(1);
    const a = approvedFor(c, { merchantId: "foreign_mid" });
    const holder = await db.pool.connect();
    await holder.query("BEGIN");
    await holder.query(`SELECT 1 FROM purchase_quotas WHERE identity_subject_id = $1 AND show_session_id = $2 FOR UPDATE`, [c.p.subjectId, c.w.sessionId]);
    const r1 = applyApproval(fx.txDeps(), input(a, "RETURN"), POLICY);
    await untilWaiters(1);
    const r2 = applyApproval(fx.txDeps(), input(a, "WEBHOOK"), POLICY);
    await untilWaiters(2);
    await holder.query("ROLLBACK");
    holder.release();
    expect((await Promise.all([r1, r2])).map((x) => x.kind)).toEqual(["review", "already_applied"]);
    const s = await full(c.orderId);
    expect(s.cases).toHaveLength(1);
    expect(s.outbox.filter((e: string) => /^ORDER_(PAYMENT_EXCESS|REVIEW_REQUIRED):/.test(e))).toHaveLength(2);
  });
});
