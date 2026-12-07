/**
 * Unit tests for the Tx1 / Tx3 transaction code (Step 6 unit 3a) WITHOUT a database: input validation, the
 * planner-instant alignment, the statement order (§13.2 lock order, writes only after every check), refusal ⇒ zero
 * writes, result normalisation, constraint mapping, the separate expireOrder transaction, and the fact that neither
 * module can reach a provider. The real PostgreSQL behaviour is in tests/contract/schema/payment-tx1-tx3.test.ts.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_RETRY_POLICY, type BookingTxDeps, type TxQueryClient } from "../../../src/server/booking/tx";
import { planningInstant } from "../../../src/server/payments/tx-common";
import { enterConfirm, validTx1Input, type Tx1Input } from "../../../src/server/payments/tx1";
import { markConfirmUnknown } from "../../../src/server/payments/tx3";

const ORDER = "00000000-0000-4000-8000-000000000001";
const PAY = "00000000-0000-4000-8000-000000000002";
const SUBJ = "00000000-0000-4000-8000-000000000003";
const SESS = "00000000-0000-4000-8000-000000000004";
const ITEMS = ["00000000-0000-4000-8000-0000000000a1", "00000000-0000-4000-8000-0000000000a2"];
const SEATS = ["00000000-0000-4000-8000-0000000000b1", "00000000-0000-4000-8000-0000000000b2"];
const HOLDS = ["00000000-0000-4000-8000-0000000000c1", "00000000-0000-4000-8000-0000000000c2"];
const REF = "ref_0123456789abcdef";
const T0 = new Date("2026-11-28T10:00:00.000Z");

type Row = Record<string, unknown>;
interface World {
  orderStatus: string;
  paymentStatus: string;
  provider: string;
  holdExpiresAt: Date;
  due: boolean;
  confirmProtectedUntil: Date | null;
  cpuDue: boolean;
  holdStatuses: string[];
  seatStatus: string;
  storedKey: string | null;
  otherKeyOwner: boolean;
  failOn?: RegExp;
}
const world = (o: Partial<World> = {}): World => ({
  orderStatus: "PENDING",
  paymentStatus: "READY",
  provider: "MOCK",
  holdExpiresAt: new Date(T0.getTime() + 60_000),
  due: false,
  confirmProtectedUntil: null,
  cpuDue: false,
  holdStatuses: ["ACTIVE", "ACTIVE"],
  seatStatus: "AVAILABLE",
  storedKey: null,
  otherKeyOwner: false,
  ...o,
});

/** A scripted executor: answers each statement shape from `w` and records every statement in order. */
function fakeDeps(w: World) {
  const log: string[] = [];
  const route = (sql: string, params: unknown[]): Row[] => {
    const s = sql.replace(/\s+/g, " ").trim();
    if (w.failOn?.test(s)) throw Object.assign(new Error("dup"), { code: "23505", constraint: "payments_provider_payment_id_uq", severity: "ERROR" });
    if (s.startsWith("SELECT set_config")) return [{}];
    if (/^SELECT "id", "order_id" FROM "payments" WHERE "merchant_payment_ref"/.test(s)) return [{ id: PAY, order_id: ORDER }];
    if (/^SELECT "id" FROM "payments" WHERE "order_id" = \$1::uuid AND "status" = 'READY'/.test(s)) return []; // expireOrder: none
    if (/^SELECT "identity_subject_id", "show_session_id" FROM "orders"/.test(s)) return [{ identity_subject_id: SUBJ, show_session_id: SESS }];
    if (/^INSERT INTO "purchase_quotas"/.test(s)) return [];
    if (/FROM "purchase_quotas" .*FOR UPDATE/.test(s)) return [{ seat_limit: 4, counted_seats: 2, version: 1, locked: 1 }];
    if (/^SELECT "id", "status", "total_amount"/.test(s))
      return [{ id: ORDER, status: w.orderStatus, total_amount: "200000", hold_expires_at: w.holdExpiresAt, confirm_protected_until: w.confirmProtectedUntil, confirmed_payment_id: null }];
    if (/^SELECT "status", "order_number", \("hold_expires_at" <= clock_timestamp\(\)\)/.test(s)) return [{ status: w.orderStatus, order_number: "NZ-1", due: w.due, payment_mode:"PG",deposit_reported_at:null }];
    if (/^SELECT "id", "provider", "status"/.test(s))
      return [{ id: PAY, provider: w.provider, status: w.paymentStatus, role: null, merchant_payment_ref: REF, provider_payment_id: w.storedKey, requested_amount: "200000", requested_method_type: "CARD" }];
    if (/^SELECT "id", "status" FROM "payments"/.test(s)) return [{ id: PAY, status: w.paymentStatus }];
    if (/^SELECT count\(\*\)::int AS "n" FROM "seat_holds"/.test(s)) return [{ n: 0 }];
    if (/^SELECT "id", "session_seat_id" FROM "order_items"/.test(s)) return ITEMS.map((id, k) => ({ id, session_seat_id: SEATS[k] }));
    if (/FROM "session_seats" WHERE "id" = \$1::uuid FOR UPDATE/.test(s)) return [{ id: params[0], show_session_id: SESS, status: w.seatStatus, price: "100000", sold_order_item_id: null }];
    if (/^SELECT "id", "order_item_id", "session_seat_id", "status" FROM "seat_holds"/.test(s))
      return HOLDS.map((id, k) => ({ id, order_item_id: ITEMS[k], session_seat_id: SEATS[k], status: w.holdStatuses[k] }));
    if (/clock_timestamp\(\)/.test(s)) return [{ at: T0, sql: "2026-11-28 10:00:00.000123+00", due: /hold_expires_at/.test(s) ? w.due : w.cpuDue }];
    if (/^SELECT "id" FROM "payments" WHERE "provider" = \$1 AND "provider_payment_id"/.test(s)) return w.otherKeyOwner ? [{ id: "other" }] : [];
    if (/^UPDATE "orders" SET "status" = 'PAYMENT_CONFIRMING'/.test(s)) return [{ confirm_protected_until: new Date(T0.getTime() + 180_000) }];
    if (/^UPDATE "payments" SET "status" = 'CONFIRMING'/.test(s)) return [{ id: PAY }];
    if (/^UPDATE "seat_holds" SET "status" = 'CONFIRMING'/.test(s)) return HOLDS.map((id) => ({ id }));
    if (/^UPDATE "orders" SET "status" = 'PAYMENT_UNKNOWN'/.test(s)) return [{ id: ORDER }];
    if (/^UPDATE "payments" SET "status" = 'UNKNOWN'/.test(s)) return [{ id: PAY }];
    if (/^UPDATE "seat_holds" SET "status" = 'EXPIRED'/.test(s)) return HOLDS.map((id) => ({ id }));
    if (/^(INSERT|UPDATE)/.test(s)) return [];
    throw new Error(`unscripted statement: ${s.slice(0, 80)}`);
  };
  let txCount = 0;
  const client: TxQueryClient = {
    $queryRawUnsafe: async <T,>(sql: string, ...params: unknown[]) => {
      log.push(sql.replace(/\s+/g, " ").trim());
      return route(sql, params) as T;
    },
  };
  const deps: BookingTxDeps = {
    startTx: async (fn) => {
      txCount++;
      return fn(client);
    },
    limits: { txMaxWaitMs: 1000, txTimeoutMs: 5000, statementTimeoutMs: 4000, lockTimeoutMs: 1000 },
    retry: { ...DEFAULT_RETRY_POLICY, maxAttempts: 1 },
  };
  return { deps, log, txCount: () => txCount };
}

const input = (o: Partial<Tx1Input> = {}): Tx1Input => ({ provider: "MOCK", merchantPaymentRef: REF, providerPaymentId: "pk_test_1", amount: BigInt(200000), ...o });
const writes = (log: string[]) => log.filter((s) => /^(INSERT|UPDATE)/.test(s) && !s.startsWith('INSERT INTO "purchase_quotas"'));
/** Index of the first statement matching `re` (fails the test when absent). */
const at = (log: string[], re: RegExp) => {
  const i = log.findIndex((s) => re.test(s));
  expect(i, String(re)).toBeGreaterThanOrEqual(0);
  return i;
};

describe("Tx1 input validation", () => {
  it("accepts the documented shapes only", () => {
    expect(validTx1Input(input())).toBe(true);
    expect(validTx1Input(input({ provider: "TOSS" }))).toBe(true);
    for (const bad of [
      { provider: "PAYPAL" },
      { merchantPaymentRef: "short" },
      { merchantPaymentRef: "has space in it" },
      { merchantPaymentRef: "x".repeat(65) },
      { providerPaymentId: "" },
      { providerPaymentId: "x".repeat(201) },
      { providerPaymentId: "tab\there" },
      { providerPaymentId: "한글키" },
      { amount: BigInt(0) },
      { amount: BigInt(-1) },
      { amount: 200000 },
      { amount: "200000" },
    ] as Partial<Tx1Input>[])
      expect(validTx1Input(input(bad)), JSON.stringify(bad, (_, v) => (typeof v === "bigint" ? `${v}n` : v))).toBe(false);
    expect(validTx1Input(null as unknown as Tx1Input)).toBe(false);
  });

  it("an invalid input never opens a transaction", async () => {
    const f = fakeDeps(world());
    expect(await enterConfirm(f.deps, input({ amount: BigInt(0) }))).toMatchObject({ kind: "refused", reason: "INVALID_INPUT", disposition: { kind: "NO_CHANGE" } });
    expect(f.txCount()).toBe(0);
  });
});

describe("planningInstant — the planner never disagrees with PostgreSQL's microsecond comparison", () => {
  const b = new Date("2026-11-28T10:00:00.000Z");
  it("due ⇒ an instant ≥ the boundary, even when the millisecond values say otherwise", () => {
    expect(planningInstant(new Date(b.getTime() - 1), b, true).getTime()).toBe(b.getTime());
    expect(planningInstant(b, b, true).getTime()).toBe(b.getTime());
    expect(planningInstant(new Date(b.getTime() + 5), b, true).getTime()).toBe(b.getTime() + 5);
  });
  it("not due ⇒ an instant strictly before the boundary (same truncated millisecond)", () => {
    expect(planningInstant(b, b, false).getTime()).toBe(b.getTime() - 1);
    expect(planningInstant(new Date(b.getTime() - 10), b, false).getTime()).toBe(b.getTime() - 10);
  });
  it("no boundary ⇒ the DB instant itself", () => {
    expect(planningInstant(b, null, false)).toBe(b);
  });
});

describe("Tx1 statement order and outcomes (scripted executor)", () => {
  it("success: locks in §13.2 order, decides after the locks, writes in lock order, normalised result", async () => {
    const f = fakeDeps(world());
    const r = await enterConfirm(f.deps, input());
    expect(r).toEqual({
      kind: "confirming",
      orderId: ORDER,
      paymentId: PAY,
      merchantPaymentRef: REF,
      providerPaymentId: "pk_test_1",
      amount: BigInt(200000),
      decidedAt: T0,
      confirmProtectedUntil: new Date(T0.getTime() + 180_000),
    });
    const L = f.log;
    const order = [
      at(L, /FROM "purchase_quotas" .*FOR UPDATE/),
      at(L, /^SELECT "id", "status", "total_amount".*FOR UPDATE/),
      at(L, /^SELECT "id", "provider", "status".*ORDER BY "id" FOR UPDATE/),
      at(L, /FROM "session_seats" WHERE "id" = \$1::uuid FOR UPDATE/),
      at(L, /clock_timestamp\(\)/),
      at(L, /^UPDATE "orders"/),
      at(L, /^UPDATE "payments"/),
      at(L, /^UPDATE "seat_holds"/),
    ];
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // the guarded UPDATEs use the decision instant text (microseconds), not now()
    expect(L.find((s) => s.startsWith('UPDATE "orders"'))).toMatch(/"hold_expires_at" > \$2::timestamptz/);
    expect(writes(L)).toHaveLength(5); // order, payment, holds, two logs
    expect(writes(L).filter((s) => s.startsWith("INSERT")).every((s) => s.includes("'RETURN'"))).toBe(true);
    expect(L.some((s) => /next_requery_at|outbox_events/.test(s))).toBe(false);
  });

  const refusals: [string, Partial<World>, Partial<Tx1Input>, string][] = [
    ["payment not READY", { paymentStatus: "CONFIRMING", orderStatus: "PAYMENT_CONFIRMING", holdStatuses: ["CONFIRMING", "CONFIRMING"], confirmProtectedUntil: T0 }, {}, "PAYMENT_NOT_READY"],
    ["order not PENDING", { orderStatus: "EXPIRED", holdStatuses: ["EXPIRED", "EXPIRED"] }, {}, "ORDER_NOT_PENDING"],
    ["A-055 amount mismatch", {}, { amount: BigInt(199999) }, "RETURN_AMOUNT_MISMATCH"],
    ["A-055 amount mismatch even when due", { due: true }, { amount: BigInt(1) }, "RETURN_AMOUNT_MISMATCH"],
    ["a hold not ACTIVE", { holdStatuses: ["ACTIVE", "RELEASED"] }, {}, "HOLDS_NOT_ACTIVE"],
    ["seat not AVAILABLE", { seatStatus: "BLOCKED" }, {}, "INCONSISTENT_STATE"],
    ["another provider", { provider: "TOSS" }, {}, "PROVIDER_MISMATCH"],
    ["key stored on another attempt", { otherKeyOwner: true }, {}, "PAYMENT_KEY_CONFLICT"],
    ["different key already stored on this attempt", { storedKey: "pk_other" }, {}, "REFERENCE_MISMATCH"],
  ];
  it.each(refusals)("refusal (%s) writes nothing and runs no expiry", async (_n, w, i, reason) => {
    const f = fakeDeps(world(w));
    expect(await enterConfirm(f.deps, input(i))).toMatchObject({ kind: "refused", reason, disposition: { kind: "NO_CHANGE" } });
    expect(writes(f.log)).toEqual([]);
    expect(f.txCount()).toBe(1);
  });

  it("expired hold: Tx1 writes nothing, then Step 5 expireOrder runs in a SECOND transaction", async () => {
    const f = fakeDeps(world({ due: true }));
    const r = await enterConfirm(f.deps, input());
    expect(r).toMatchObject({ kind: "refused", reason: "HOLD_EXPIRED", disposition: { kind: "EXPIRE_ORDER" }, expiry: { kind: "expired", orderId: ORDER } });
    expect(f.txCount()).toBe(2);
    const firstTxEnd = f.log.findIndex((s, k) => k > 0 && s.startsWith("SELECT set_config"));
    expect(writes(f.log.slice(0, firstTxEnd))).toEqual([]);
  });

  it("a concurrent key race caught by payments_provider_payment_id_uq becomes PAYMENT_KEY_CONFLICT (rolled back, no expiry)", async () => {
    const f = fakeDeps(world({ failOn: /^UPDATE "payments" SET "status" = 'CONFIRMING'/ }));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await enterConfirm(f.deps, input())).toMatchObject({ kind: "refused", reason: "PAYMENT_KEY_CONFLICT", disposition: { kind: "NO_CHANGE" } });
    expect(f.txCount()).toBe(1);
    vi.restoreAllMocks();
  });
});

describe("Tx3 decisions (scripted executor)", () => {
  const confirming = (o: Partial<World> = {}) =>
    world({ orderStatus: "PAYMENT_CONFIRMING", paymentStatus: "CONFIRMING", holdStatuses: ["CONFIRMING", "CONFIRMING"], storedKey: "pk", confirmProtectedUntil: new Date(T0.getTime() - 1), cpuDue: true, ...o });

  it("due: payment UNKNOWN + order PAYMENT_UNKNOWN only — no hold, seat, quota, requery or outbox statement", async () => {
    const f = fakeDeps(confirming());
    expect(await markConfirmUnknown(f.deps, ORDER)).toEqual({ kind: "unknown", orderId: ORDER, paymentId: PAY, decidedAt: T0 });
    const w = writes(f.log);
    expect(w).toHaveLength(4);
    expect(w.some((s) => /seat_holds|session_seats|purchase_quotas|next_requery_at|outbox_events/.test(s))).toBe(false);
    expect(f.log.some((s) => /session_seats/.test(s))).toBe(false);
    expect(w.filter((s) => s.startsWith("INSERT")).every((s) => s.includes("'SYSTEM'"))).toBe(true);
    expect(f.log.find((s) => s.startsWith('UPDATE "orders"'))).toMatch(/"confirm_protected_until" <= \$2::timestamptz/);
  });

  it.each([
    ["not due", confirming({ confirmProtectedUntil: new Date(T0.getTime() + 1), cpuDue: false }), "not_due"],
    ["boundary equal at ms precision but DB says not due", confirming({ confirmProtectedUntil: T0, cpuDue: false }), "not_due"],
    ["already UNKNOWN", confirming({ orderStatus: "PAYMENT_UNKNOWN", paymentStatus: "UNKNOWN" }), "not_confirming"],
    ["SUCCEEDED / PAID", confirming({ orderStatus: "PAID", paymentStatus: "SUCCEEDED" }), "not_confirming"],
    ["FAILED / PENDING", confirming({ orderStatus: "PENDING", paymentStatus: "FAILED", holdStatuses: ["ACTIVE", "ACTIVE"] }), "not_confirming"],
    ["inconsistent holds", confirming({ holdStatuses: ["CONFIRMING", "ACTIVE"] }), "inconsistent"],
  ] as const)("%s → %s, nothing written", async (_n, w, kind) => {
    const f = fakeDeps(w);
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await markConfirmUnknown(f.deps, ORDER)).kind).toBe(kind);
    expect(writes(f.log)).toEqual([]);
    vi.restoreAllMocks();
  });

  it("boundary equal at ms precision and DB says due → unknown", async () => {
    const f = fakeDeps(confirming({ confirmProtectedUntil: T0, cpuDue: true }));
    expect((await markConfirmUnknown(f.deps, ORDER)).kind).toBe("unknown");
  });

  it("a malformed order id never opens a transaction", async () => {
    const f = fakeDeps(confirming());
    expect(await markConfirmUnknown(f.deps, "x")).toEqual({ kind: "not_found", orderId: "x" });
    expect(f.txCount()).toBe(0);
  });
});

describe("provider separation", () => {
  it("the transaction modules import no provider implementation and make no network call", () => {
    for (const file of ["tx1.ts", "tx3.ts", "tx-common.ts"]) {
      const src = readFileSync(new URL(`../../../src/server/payments/${file}`, import.meta.url), "utf8");
      const imports = [...src.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
      expect(imports.filter((p) => /providers\/(mock|toss)/.test(p)), file).toEqual([]);
      expect(imports.every((p) => p.startsWith(".")), file).toBe(true); // no SDK / HTTP client
      const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
      expect(code, file).not.toMatch(/\bfetch\s*\(|\.confirm\s*\(|getPaymentByKey/);
    }
  });
});
