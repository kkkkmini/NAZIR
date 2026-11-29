/** Reconciliation (거래 대사): classification, windows, pagination, restart, failures, lease — no database. */
import { describe, expect, it, vi } from "vitest";
import { classify, RECON_DEFAULTS, runReconciliation, type ReconConfig } from "@/server/payments/reconciliation/reconcile";
import { normalizeTossTransaction, tossLocalDateTime, TossTransactionSource } from "@/server/payments/reconciliation/toss-transactions";
import type { Checkpoint, Finding, KnownPayment, PgTransaction, ReconStore, TransactionPage, TransactionSource } from "@/server/payments/reconciliation/types";

const NOW = new Date("2026-12-01T03:00:00Z");
const tx = (n: number, o: Partial<PgTransaction> = {}): PgTransaction => ({
  transactionKey: `txk_${String(n).padStart(4, "0")}`,
  providerPaymentId: `pk_${n}`,
  merchantPaymentRef: `nzp_ref_${n}`,
  merchantId: "mid_ok",
  status: "DONE",
  statusRaw: "DONE",
  amount: BigInt(10000),
  currency: "KRW",
  transactionAt: new Date(NOW.getTime() - 3600_000),
  methodRaw: "카드",
  ...o,
});
const paid = (o: Partial<KnownPayment> = {}): KnownPayment => ({ id: "p1", orderId: "o1", status: "SUCCEEDED", role: "PRIMARY", providerPaymentId: "pk_1", merchantPaymentRef: "nzp_ref_1", requestedAmount: BigInt(10000), approvedAmount: BigInt(10000), refundedAmount: BigInt(0), ...o });
const MIDS = ["mid_ok"];
const types = (fs: Finding[]) => fs.map((f) => f.type).sort();

describe("classify", () => {
  it("a matching approval of a sold payment → nothing", () => expect(classify(tx(1), paid(), MIDS)).toEqual([]));
  it("approval without a NAZIR payment → UNKNOWN_APPROVAL", () => expect(types(classify(tx(1), null, MIDS))).toEqual(["UNKNOWN_APPROVAL"]));
  it("amount / currency mismatch → AMOUNT_MISMATCH", () => {
    expect(types(classify(tx(1, { amount: BigInt(9000) }), paid(), MIDS))).toEqual(["AMOUNT_MISMATCH"]);
    expect(types(classify(tx(1, { currency: "USD" }), paid(), MIDS))).toEqual(["AMOUNT_MISMATCH"]);
  });
  it.each(["CONFIRMING", "UNKNOWN", "READY", "FAILED", "CANCELED"])("PG approved while NAZIR is %s → MISSED_APPROVAL (recovery gap)", (st) =>
    expect(types(classify(tx(1), paid({ status: st, role: null, approvedAmount: null }), MIDS))).toEqual(["MISSED_APPROVAL"]));
  it("approval of an EXCESS payment → EXCESS_PAYMENT", () => expect(types(classify(tx(1), paid({ role: "EXCESS" }), MIDS))).toEqual(["EXCESS_PAYMENT"]));
  it("foreign mId → MERCHANT_ID_MISMATCH (plus the other findings)", () => expect(types(classify(tx(1, { merchantId: "other" }), null, MIDS))).toEqual(["MERCHANT_ID_MISMATCH", "UNKNOWN_APPROVAL"]));
  it("cancellations: external (no refund recorded), refund check, unknown payment, not approved in NAZIR", () => {
    expect(types(classify(tx(1, { status: "CANCELED" }), paid(), MIDS))).toEqual(["EXTERNAL_CANCEL"]);
    expect(types(classify(tx(1, { status: "PARTIAL_CANCELED" }), paid({ refundedAmount: BigInt(5000) }), MIDS))).toEqual(["REFUND_MISMATCH"]);
    expect(types(classify(tx(1, { status: "CANCELED" }), null, MIDS))).toEqual(["UNKNOWN_CANCEL"]);
    expect(types(classify(tx(1, { status: "CANCELED" }), paid({ status: "FAILED" }), MIDS))).toEqual(["REFUND_MISMATCH"]);
  });
  it("other statuses are ignored; dedupe key is per type and transaction; detail carries no raw body", () => {
    expect(classify(tx(1, { status: "OTHER", statusRaw: "ABORTED" }), null, MIDS)).toEqual([]);
    const [f] = classify(tx(7), null, MIDS);
    expect(f.dedupeKey).toBe("UNKNOWN_APPROVAL:txk_0007");
    expect(Object.keys(f.detail).sort()).toEqual(["pgAmount", "pgStatus"]);
  });
});

class MemStore implements ReconStore {
  cp: Checkpoint | null = null;
  findings = new Map<string, Finding>();
  leased = false;
  saves: Checkpoint[] = [];
  async acquireLease() {
    if (this.leased) return false;
    this.leased = true;
    return true;
  }
  async releaseLease() {
    this.leased = false;
  }
  async loadCheckpoint() {
    return this.cp;
  }
  async saveCheckpoint(c: Checkpoint) {
    this.cp = c;
    this.saves.push(c);
  }
  async recordFinding(f: Finding) {
    if (this.findings.has(f.dedupeKey)) return false;
    this.findings.set(f.dedupeKey, f);
    return true;
  }
}

/** A ledger served in transactionKey order with cursor semantics; faults by call index. */
function ledger(all: PgTransaction[], faults: Record<number, TransactionPage> = {}) {
  const calls: { from: Date; to: Date; startingAfter: string | null; limit: number }[] = [];
  const source: TransactionSource = {
    async fetchPage(q) {
      calls.push(q);
      const f = faults[calls.length - 1];
      if (f) return f;
      const inWin = all.filter((t) => t.transactionAt >= q.from && t.transactionAt <= q.to).sort((a, b) => a.transactionKey.localeCompare(b.transactionKey));
      const start = q.startingAfter ? inWin.findIndex((t) => t.transactionKey === q.startingAfter) + 1 : 0;
      return { kind: "page", items: inWin.slice(start, start + q.limit), unreadable: 0 };
    },
  };
  return { source, calls };
}
const cfg = (o: Partial<ReconConfig> = {}): ReconConfig => ({ ...RECON_DEFAULTS, pageSize: 2, maxPages: 10, expectedMerchantIds: MIDS, ...o });
const reader = (known: Record<string, KnownPayment> = {}) => ({ find: vi.fn(async (pk: string): Promise<KnownPayment | null> => known[pk] ?? null) });

describe("runReconciliation", () => {
  it("first run: lookback window, every page read with startingAfter, checkpoint advances to now − lag, findings recorded once", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const store = new MemStore();
    const l = ledger([tx(1), tx(2), tx(3), tx(4), tx(5)]);
    const s = await runReconciliation({ source: l.source, reader: reader(), store, now: async () => NOW, config: cfg() });
    expect(s).toMatchObject({ status: "COMPLETE", pages: 3, transactions: 5, newFindings: 5 });
    expect(l.calls.map((c) => c.startingAfter)).toEqual([null, "txk_0002", "txk_0004"]);
    expect(store.cp).toEqual({ until: new Date(NOW.getTime() - RECON_DEFAULTS.lagMs), inProgress: null });
    expect(store.leased).toBe(false);
  });

  it("next run re-reads the overlap; findings are idempotent (no duplicates)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const store = new MemStore();
    const l = ledger([tx(1), tx(2)]);
    await runReconciliation({ source: l.source, reader: reader(), store, now: async () => NOW, config: cfg() });
    const later = new Date(NOW.getTime() + 10 * 60_000);
    const s2 = await runReconciliation({ source: l.source, reader: reader(), store, now: async () => later, config: cfg({ overlapMs: 2 * 3600_000 }) });
    expect(s2.transactions).toBe(2);
    expect(s2.newFindings).toBe(0);
    expect(l.calls.at(-1)!.from.getTime()).toBe(NOW.getTime() - RECON_DEFAULTS.lagMs - 2 * 3600_000);
  });

  it.each(["rate_limited", "timeout", "server_error", "auth_or_config", "unreadable"] as const)(
    "a failed page (%s) → PARTIAL + alert, progress kept; the next run resumes after the last done transaction, nothing skipped",
    async (reason) => {
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      const store = new MemStore();
      const l = ledger([tx(1), tx(2), tx(3), tx(4), tx(5)], { 1: { kind: "failed", reason } });
      const s = await runReconciliation({ source: l.source, reader: reader(), store, now: async () => NOW, config: cfg() });
      expect(s).toMatchObject({ status: "PARTIAL", failure: reason, transactions: 2 });
      expect(store.cp!.inProgress!.after).toBe("txk_0002");
      expect(err.mock.calls.some((c) => String(c[0]).startsWith("[ALERT][payment-reconciliation] page failed"))).toBe(true);
      const s2 = await runReconciliation({ source: l.source, reader: reader(), store, now: async () => NOW, config: cfg() });
      expect(s2).toMatchObject({ status: "COMPLETE", transactions: 3 });
      expect(l.calls.at(-2)!.startingAfter).toBe("txk_0002");
      expect(store.findings.size).toBe(5);
    },
  );

  it("crash between pages (store write after page 1, then throw) → the next run resumes from the saved cursor", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const store = new MemStore();
    const l = ledger([tx(1), tx(2), tx(3)]);
    const r = reader();
    r.find.mockImplementationOnce(async () => null).mockImplementationOnce(async () => null).mockImplementationOnce(async () => {
      throw new Error("db down");
    });
    await expect(runReconciliation({ source: l.source, reader: r, store, now: async () => NOW, config: cfg() })).rejects.toThrow("db down");
    expect(store.leased).toBe(false);
    expect(store.cp!.inProgress!.after).toBe("txk_0002");
    const s = await runReconciliation({ source: l.source, reader: reader(), store, now: async () => NOW, config: cfg() });
    expect(s.status).toBe("COMPLETE");
    expect(store.findings.size).toBe(3);
  });

  it("a concurrent run holding the lease → SKIPPED_LOCKED, no PG call", async () => {
    const store = new MemStore();
    store.leased = true;
    const l = ledger([tx(1)]);
    expect((await runReconciliation({ source: l.source, reader: reader(), store, now: async () => NOW, config: cfg() })).status).toBe("SKIPPED_LOCKED");
    expect(l.calls).toHaveLength(0);
  });

  it("max pages bounds a run (PARTIAL, continues next run); nothing due when the checkpoint is at now − lag", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const store = new MemStore();
    const l = ledger([1, 2, 3, 4, 5, 6, 7].map((n) => tx(n)));
    expect((await runReconciliation({ source: l.source, reader: reader(), store, now: async () => NOW, config: cfg({ maxPages: 2 }) })).failure).toBe("max_pages");
    expect((await runReconciliation({ source: l.source, reader: reader(), store, now: async () => NOW, config: cfg({ maxPages: 5 }) })).status).toBe("COMPLETE");
    expect(store.findings.size).toBe(7);
    expect((await runReconciliation({ source: l.source, reader: reader(), store, now: async () => NOW, config: cfg() })).status).toBe("NOTHING_DUE");
  });

  it("a matching sold payment produces no finding; the reader is not asked for ignored statuses", async () => {
    const store = new MemStore();
    const r = reader({ pk_1: paid() });
    const l = ledger([tx(1), tx(2, { status: "OTHER", statusRaw: "ABORTED" })]);
    const s = await runReconciliation({ source: l.source, reader: r, store, now: async () => NOW, config: cfg({ pageSize: 10 }) });
    expect(s).toMatchObject({ newFindings: 0, ignored: 1 });
    expect(r.find).toHaveBeenCalledTimes(1);
  });
});

describe("Toss transactions source", () => {
  const ok = { transactionKey: "txk_1", paymentKey: "pk_1", orderId: "nzp_abc123", mId: "tosspayments", status: "DONE", amount: 1000, currency: "KRW", transactionAt: "2026-12-01T12:00:00+09:00", method: "카드" };
  it("normalizes a documented Transaction object; rejects malformed ones", () => {
    expect(normalizeTossTransaction(ok)).toMatchObject({ transactionKey: "txk_1", providerPaymentId: "pk_1", status: "DONE", amount: BigInt(1000), merchantId: "tosspayments" });
    expect(normalizeTossTransaction({ ...ok, status: "ABORTED" })!.status).toBe("OTHER");
    for (const bad of [null, {}, { ...ok, amount: "1000" }, { ...ok, transactionAt: "x" }, { ...ok, orderId: "bad ref" }, { ...ok, paymentKey: "" }]) expect(normalizeTossTransaction(bad)).toBeNull();
  });
  it("dates are sent as Asia/Seoul local time without offset", () => expect(tossLocalDateTime(new Date("2026-12-01T03:04:05Z"))).toBe("2026-12-01T12:04:05"));
  it("query, Basic auth, status mapping, cursor safety", async () => {
    const calls: { url: string; auth: string }[] = [];
    const mk = (status: number, body: string) => new TossTransactionSource("test_gsk_abc123", async (url, init) => {
      calls.push({ url, auth: init.headers.Authorization });
      return { status, text: async () => body } as never;
    });
    const r = await mk(200, JSON.stringify([ok])).fetchPage({ from: new Date("2026-12-01T00:00:00Z"), to: new Date("2026-12-01T01:00:00Z"), startingAfter: "txk_0", limit: 9999 });
    expect(r).toMatchObject({ kind: "page", unreadable: 0 });
    const u = new URL(calls[0].url);
    expect(u.pathname).toBe("/v1/transactions");
    expect(Object.fromEntries(u.searchParams)).toEqual({ startDate: "2026-12-01T09:00:00", endDate: "2026-12-01T10:00:00", limit: "5000", startingAfter: "txk_0" });
    expect(calls[0].auth).toBe(`Basic ${Buffer.from("test_gsk_abc123:").toString("base64")}`);
    for (const [st, reason] of [[429, "rate_limited"], [401, "auth_or_config"], [500, "server_error"], [404, "unexpected_status"]] as const)
      expect(await mk(st, "{}").fetchPage({ from: NOW, to: NOW, startingAfter: null, limit: 1 })).toEqual({ kind: "failed", reason });
    expect(await mk(200, "{").fetchPage({ from: NOW, to: NOW, startingAfter: null, limit: 1 })).toEqual({ kind: "failed", reason: "unreadable" });
    expect(await mk(200, JSON.stringify([ok, { bad: 1 }])).fetchPage({ from: NOW, to: NOW, startingAfter: null, limit: 2 })).toEqual({ kind: "failed", reason: "unreadable" });
    expect(await mk(200, JSON.stringify([{ bad: 1 }, ok])).fetchPage({ from: NOW, to: NOW, startingAfter: null, limit: 2 })).toMatchObject({ kind: "page", unreadable: 1 });
    const boom = new TossTransactionSource("test_gsk_abc123", async () => { throw new Error("net"); });
    expect(await boom.fetchPage({ from: NOW, to: NOW, startingAfter: null, limit: 1 })).toEqual({ kind: "failed", reason: "transport_error" });
    expect(() => new TossTransactionSource("test_sk_abc")).toThrow();
  });
});
