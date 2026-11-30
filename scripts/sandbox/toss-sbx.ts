/**
 * Toss Sandbox experiments (TEST_PLAN §7.13) for one test payment authenticated on docs/sandbox/toss-sandbox.html.
 * Runs through NAZIR's real TossPaymentProvider (request builder, mapping) and TossTransactionSource. TEST keys only.
 *
 *   SBX_TOSS_SECRET_KEY=test_gsk_… npx tsx scripts/sandbox/toss-sbx.ts '<JSON the page showed>' > result.json
 *
 * The secret key comes from the environment only (never an argument, never printed). The docs test key contains
 * "_docs_", which NAZIR's key format check refuses: the provider is then built with a placeholder and the Authorization
 * header is replaced in the fetch wrapper (so the key format / env check is NOT verified by this script).
 * case=approve (run within 10 minutes of the redirect): lookup before confirm (SBX-06) → confirm (SBX-01, mId) →
 *   same key again (SBX-03) → same key twice concurrently (SBX-04) → a DIFFERENT key (why keys are fixed) → lookup
 *   (DONE) → transactions of the last hour (SBX-13 shape, SBX-14 mId).
 * case=expire: lookup now → wait until 11 minutes after the redirect → lookup + confirm (SBX-07) → lookup.
 * case=cancel: records the fail/cancel parameters (SBX-12). Every case reports whether `rn` survived (SBX-10).
 */
import { TossPaymentProvider, type FetchLike } from "../../src/server/payments/providers/toss";
import { TossTransactionSource } from "../../src/server/payments/reconciliation/toss-transactions";

const key = process.env.SBX_TOSS_SECRET_KEY ?? "";
if (!/^test_gsk_[A-Za-z0-9_]+$/.test(key)) throw new Error("SBX_TOSS_SECRET_KEY must be a TEST 결제창형 secret key (test_gsk_…)");
const input = JSON.parse(process.argv[2] ?? "{}") as { returnedAt?: string; query?: Record<string, string | string[]>; rnPreserved?: boolean; paymentRequestMethod?: unknown };
const q = input.query ?? {};
const one = (k: string) => (typeof q[k] === "string" ? (q[k] as string) : null);
const auth = `Basic ${Buffer.from(`${key}:`).toString("base64")}`;
const raw: { at: string; path: string; status: number; body: unknown }[] = [];
const redact = (b: unknown) => JSON.parse(JSON.stringify(b, (k, v) => (["number", "approveNo", "customerName", "customerMobilePhone", "customerEmail", "receiptUrl", "checkout", "url"].includes(k) ? "[redacted]" : v)));
const f: FetchLike = async (url, init) => {
  const r = await fetch(url, { ...init, headers: { ...init.headers, Authorization: auth } } as RequestInit);
  const text = await r.text();
  let body: unknown = text.slice(0, 2000);
  try { body = redact(JSON.parse(text)); } catch { /* keep text */ }
  raw.push({ at: new Date().toISOString(), path: new URL(url).pathname + (init.method === "POST" ? ` ${init.headers["Idempotency-Key"] ?? ""}` : ""), status: r.status, body });
  return { status: r.status, text: async () => text } as Awaited<ReturnType<FetchLike>>;
};
const provider = new TossPaymentProvider({ secretKey: "test_gsk_placeholder0000", fetch: f });
const tx = new TossTransactionSource("test_gsk_placeholder0000", f);
const out: Record<string, unknown> = { case: one("case"), step: one("step"), rnPreserved: input.rnPreserved, query: q, paymentRequestMethod: input.paymentRequestMethod };
const step = async (name: string, fn: () => Promise<unknown>) => {
  const before = raw.length;
  try { out[name] = { mapped: await fn(), http: raw.slice(before) }; } catch (e) { out[name] = { error: String(e), http: raw.slice(before) }; }
};
const json = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x), 2);

(async () => {
  const pk = one("paymentKey"), orderId = one("orderId"), amount = one("amount");
  if (one("step") === "success" && pk && orderId && amount) {
    const ci = (k: string) => ({ providerPaymentId: pk, merchantPaymentRef: orderId, amount: BigInt(amount), idempotencyKey: k });
    const k1 = `nazir-sbx-${orderId}`.slice(0, 64);
    if (one("case") === "expire") {
      await step("E7_lookup_after_auth", () => provider.getPaymentByKey({ providerPaymentId: pk }));
      const ret = Date.parse(input.returnedAt ?? "") || Date.now();
      const wait = ret + 11 * 60_000 - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      await step("E7_lookup_after_11min", () => provider.getPaymentByKey({ providerPaymentId: pk }));
      await step("E7_confirm_after_11min", () => provider.confirm(ci(k1)));
      await step("E7_lookup_after_confirm", () => provider.getPaymentByKey({ providerPaymentId: pk }));
    } else {
      await step("S06_lookup_before_confirm", () => provider.getPaymentByKey({ providerPaymentId: pk }));
      await step("S01_confirm", () => provider.confirm(ci(k1)));
      await step("S03_same_key_again", () => provider.confirm(ci(k1)));
      await step("S04_same_key_concurrent", () => Promise.all([provider.confirm(ci(k1)), provider.confirm(ci(k1))]));
      await step("S03b_other_key", () => provider.confirm(ci(`${k1}-other`.slice(0, 80))));
      await step("S_lookup_after", () => provider.getPaymentByKey({ providerPaymentId: pk }));
      const now = new Date();
      await step("S13_transactions", () => tx.fetchPage({ from: new Date(now.getTime() - 3600_000), to: now, startingAfter: null, limit: 50 }));
    }
  }
  console.log(json(out));
})();
