/**
 * Reconciliation run (Step 6, E-012 alternative). Pure orchestration over injected source / reader / store.
 *
 * Window: [checkpoint.until − OVERLAP, min(now − LAG, checkpoint.until + MAX_WINDOW)]. The overlap re-reads the tail of
 * the previous window (late-indexed transactions); findings are idempotent by dedupeKey, so a re-read never duplicates.
 * LAG keeps the run behind "now" (the ledger may index a transaction a little later than transactionAt).
 * Pagination: `startingAfter` = last transactionKey; progress (window + cursor) is saved after EVERY page, so a crash
 * or timeout resumes inside the same window; the checkpoint advances only when the whole window was read.
 * A failed page (429, timeout, 5xx, auth, unreadable) stops the run with status PARTIAL and an alert — nothing is
 * skipped. A lease makes concurrent runs no-ops. MAX_PAGES bounds one run (the next run continues).
 */
import type { Checkpoint, Finding, KnownPayment, PaymentReader, PgTransaction, ReconStore, TransactionSource } from "./types";

export interface ReconConfig {
  overlapMs: number;
  lagMs: number;
  maxWindowMs: number;
  /** Where the very first run starts (no checkpoint yet). */
  initialLookbackMs: number;
  pageSize: number;
  maxPages: number;
  leaseMs: number;
  expectedMerchantIds: readonly string[];
}

export const RECON_DEFAULTS: Omit<ReconConfig, "expectedMerchantIds"> = {
  overlapMs: 30 * 60_000,
  lagMs: 5 * 60_000,
  maxWindowMs: 24 * 3600_000,
  initialLookbackMs: 24 * 3600_000,
  pageSize: 500,
  maxPages: 20,
  leaseMs: 15 * 60_000,
};

export interface ReconDeps {
  source: TransactionSource;
  reader: PaymentReader;
  store: ReconStore;
  now: () => Promise<Date>;
  config: ReconConfig;
}

export interface ReconSummary {
  status: "COMPLETE" | "PARTIAL" | "SKIPPED_LOCKED" | "NOTHING_DUE";
  window: { from: string; to: string } | null;
  pages: number;
  transactions: number;
  ignored: number;
  unreadable: number;
  newFindings: number;
  failure?: string;
}

const WAITING = new Set(["CONFIRMING", "UNKNOWN", "READY", "FAILED", "CANCELED"]);

/** Findings for one PG transaction, given what NAZIR knows. Pure. */
export function classify(t: PgTransaction, p: KnownPayment | null, expectedMids: readonly string[]): Finding[] {
  const base = { transactionKey: t.transactionKey, providerPaymentId: t.providerPaymentId, merchantPaymentRef: t.merchantPaymentRef, paymentId: p?.id ?? null, orderId: p?.orderId ?? null };
  const f = (type: Finding["type"], detail: Finding["detail"]): Finding => ({ ...base, type, dedupeKey: `${type}:${t.transactionKey}`, detail: { pgStatus: t.statusRaw, pgAmount: t.amount.toString(), ...detail } });
  const out: Finding[] = [];
  if (t.status === "OTHER") return out;
  if (t.merchantId !== null && expectedMids.length > 0 && !expectedMids.includes(t.merchantId)) out.push(f("MERCHANT_ID_MISMATCH", { pgMerchantId: t.merchantId }));

  if (t.status === "DONE") {
    if (!p) return [...out, f("UNKNOWN_APPROVAL", {})];
    const expected = p.approvedAmount ?? p.requestedAmount;
    if (t.amount !== expected || t.currency !== "KRW") out.push(f("AMOUNT_MISMATCH", { nazirAmount: expected.toString(), currency: t.currency }));
    if (WAITING.has(p.status)) out.push(f("MISSED_APPROVAL", { nazirStatus: p.status }));
    else if (p.status === "SUCCEEDED" && p.role === "EXCESS") out.push(f("EXCESS_PAYMENT", { nazirRefunded: p.refundedAmount.toString() }));
    return out;
  }
  // CANCELED / PARTIAL_CANCELED
  if (!p) return [...out, f("UNKNOWN_CANCEL", {})];
  if (p.status !== "SUCCEEDED") return [...out, f("REFUND_MISMATCH", { nazirStatus: p.status, nazirRefunded: p.refundedAmount.toString() })];
  if (p.refundedAmount === BigInt(0)) return [...out, f("EXTERNAL_CANCEL", { nazirRefunded: "0", partial: t.status === "PARTIAL_CANCELED" })];
  // NAZIR has recorded refunds: the per-transaction cancel amount semantics are unverified (SBX-09/13) → operator check.
  return [...out, f("REFUND_MISMATCH", { nazirRefunded: p.refundedAmount.toString(), partial: t.status === "PARTIAL_CANCELED", check: "verify cancel total" })];
}

export async function runReconciliation(deps: ReconDeps): Promise<ReconSummary> {
  const c = deps.config;
  const summary: ReconSummary = { status: "COMPLETE", window: null, pages: 0, transactions: 0, ignored: 0, unreadable: 0, newFindings: 0 };
  if (!(await deps.store.acquireLease(c.leaseMs))) return { ...summary, status: "SKIPPED_LOCKED" };
  try {
    const now = await deps.now();
    const cp: Checkpoint = (await deps.store.loadCheckpoint()) ?? { until: new Date(now.getTime() - c.initialLookbackMs), inProgress: null };
    let win = cp.inProgress;
    if (!win) {
      const from = new Date(cp.until.getTime() - c.overlapMs);
      const to = new Date(Math.min(now.getTime() - c.lagMs, cp.until.getTime() + c.maxWindowMs));
      if (to.getTime() <= cp.until.getTime()) return { ...summary, status: "NOTHING_DUE" };
      win = { from, to, after: null };
    }
    summary.window = { from: win.from.toISOString(), to: win.to.toISOString() };

    for (let page = 0; page < c.maxPages; page++) {
      const r = await deps.source.fetchPage({ from: win.from, to: win.to, startingAfter: win.after, limit: c.pageSize });
      if (r.kind === "failed") {
        console.error(`[ALERT][payment-reconciliation] page failed (${r.reason}); window kept for the next run`);
        await deps.store.saveCheckpoint({ until: cp.until, inProgress: win });
        return { ...summary, status: "PARTIAL", failure: r.reason };
      }
      summary.pages++;
      summary.unreadable += r.unreadable;
      if (r.unreadable > 0) console.error(`[ALERT][payment-reconciliation] ${r.unreadable} unreadable transaction(s) in a page`);
      for (const t of r.items) {
        summary.transactions++;
        if (t.status === "OTHER") summary.ignored++;
        const p = t.status === "OTHER" ? null : await deps.reader.find(t.providerPaymentId, t.merchantPaymentRef);
        for (const f of classify(t, p, c.expectedMerchantIds)) {
          if (await deps.store.recordFinding(f)) {
            summary.newFindings++;
            console.error(`[ALERT][payment-reconciliation] ${f.type} transaction=${f.transactionKey} payment=${f.paymentId ?? "-"}`);
          }
        }
      }
      const last = r.items.at(-1);
      if (r.items.length + r.unreadable < c.pageSize || !last) {
        await deps.store.saveCheckpoint({ until: win.to, inProgress: null });
        return summary;
      }
      win = { ...win, after: last.transactionKey };
      await deps.store.saveCheckpoint({ until: cp.until, inProgress: win });
    }
    return { ...summary, status: "PARTIAL", failure: "max_pages" };
  } finally {
    await deps.store.releaseLease();
  }
}
