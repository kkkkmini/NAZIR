/**
 * Toss `GET /v1/transactions` as a TransactionSource (결제창형 `gsk`, Basic auth — the same key the provider uses).
 * Documented (reference "거래 조회"): startDate / endDate `yyyy-MM-dd'T'HH:mm:ss` (no offset — sent in Asia/Seoul time,
 * UNVERIFIED: SBX-13), `startingAfter` = transactionKey, `limit` ≤ 5000 (default 100), up to 60 s per call, 429 on
 * abnormal volume in live. Response: an array of Transaction objects. Every call failure is reported, never guessed.
 */
import type { FetchLike } from "../providers/toss";
import { TOSS_API_BASE } from "../providers/toss";
import type { PgTransaction, TransactionPage, TransactionSource } from "./types";

export const TOSS_TRANSACTIONS_TIMEOUT_MS = 65_000;
const SECRET_KEY = /^(test|live)_gsk_[A-Za-z0-9]+$/;
const KEY = /^[\x21-\x7e]{1,200}$/;

/** `yyyy-MM-ddTHH:mm:ss` in Asia/Seoul. */
export function tossLocalDateTime(d: Date): string {
  const k = new Date(d.getTime() + 9 * 3600_000);
  return k.toISOString().slice(0, 19);
}

function mapStatus(s: unknown): PgTransaction["status"] {
  return s === "DONE" || s === "CANCELED" || s === "PARTIAL_CANCELED" ? s : "OTHER";
}

/** One Transaction object → PgTransaction, or null when a required field is missing / malformed. */
export function normalizeTossTransaction(o: unknown): PgTransaction | null {
  if (!o || typeof o !== "object") return null;
  const t = o as Record<string, unknown>;
  const at = typeof t.transactionAt === "string" ? new Date(t.transactionAt) : null;
  if (typeof t.transactionKey !== "string" || !KEY.test(t.transactionKey)) return null;
  if (typeof t.paymentKey !== "string" || !KEY.test(t.paymentKey)) return null;
  if (typeof t.orderId !== "string" || !/^[A-Za-z0-9_=-]{1,64}$/.test(t.orderId)) return null;
  if (typeof t.amount !== "number" || !Number.isSafeInteger(t.amount) || t.amount < 0) return null;
  if (!at || Number.isNaN(at.getTime()) || typeof t.status !== "string") return null;
  return {
    transactionKey: t.transactionKey,
    providerPaymentId: t.paymentKey,
    merchantPaymentRef: t.orderId,
    merchantId: typeof t.mId === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(t.mId) ? t.mId : null,
    status: mapStatus(t.status),
    statusRaw: t.status.slice(0, 30),
    amount: BigInt(t.amount),
    currency: typeof t.currency === "string" ? t.currency : "",
    transactionAt: at,
    methodRaw: typeof t.method === "string" ? t.method.slice(0, 50) : null,
  };
}

export class TossTransactionSource implements TransactionSource {
  readonly #auth: string;
  constructor(
    secretKey: string,
    private readonly fetchImpl: FetchLike = globalThis.fetch as unknown as FetchLike,
    private readonly base = TOSS_API_BASE,
    private readonly timeoutMs = TOSS_TRANSACTIONS_TIMEOUT_MS,
  ) {
    if (!SECRET_KEY.test(secretKey)) throw new Error("Toss secret key must be a 결제창형 key (test_gsk_… / live_gsk_…)");
    this.#auth = `Basic ${Buffer.from(`${secretKey}:`, "utf8").toString("base64")}`;
  }

  async fetchPage(q: { from: Date; to: Date; startingAfter: string | null; limit: number }): Promise<TransactionPage> {
    const params = new URLSearchParams({ startDate: tossLocalDateTime(q.from), endDate: tossLocalDateTime(q.to), limit: String(Math.min(Math.max(1, q.limit), 5000)) });
    if (q.startingAfter) params.set("startingAfter", q.startingAfter);
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.timeoutMs);
    let status: number;
    let text: string;
    try {
      const r = await this.fetchImpl(`${this.base}/v1/transactions?${params}`, { method: "GET", headers: { Authorization: this.#auth }, body: null, signal: ctl.signal, redirect: "error", cache: "no-store" });
      status = r.status;
      text = await r.text();
    } catch {
      return { kind: "failed", reason: ctl.signal.aborted ? "timeout" : "transport_error" };
    } finally {
      clearTimeout(timer);
    }
    if (status === 429) return { kind: "failed", reason: "rate_limited" };
    if (status === 401 || status === 403) return { kind: "failed", reason: "auth_or_config" };
    if (status >= 500) return { kind: "failed", reason: "server_error" };
    if (status !== 200) return { kind: "failed", reason: "unexpected_status" };
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return { kind: "failed", reason: "unreadable" };
    }
    if (!Array.isArray(body)) return { kind: "failed", reason: "unreadable" };
    const items: PgTransaction[] = [];
    let unreadable = 0;
    for (const o of body) {
      const t = normalizeTossTransaction(o);
      if (t) items.push(t);
      else unreadable++;
    }
    // cursor safety: an unreadable LAST element would lose the cursor → treat the page as unreadable (nothing skipped)
    if (body.length > 0 && normalizeTossTransaction(body[body.length - 1]) === null) return { kind: "failed", reason: "unreadable" };
    return { kind: "page", items, unreadable };
  }
}
