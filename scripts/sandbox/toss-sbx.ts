/**
 * Toss Sandbox experiments (TEST_PLAN §7.13) for test payments authenticated on docs/sandbox/toss-sandbox.html.
 * Runs through NAZIR's real TossPaymentProvider (request builder, mapping) and TossTransactionSource. TEST keys only.
 *
 *   SBX_TOSS_SECRET_KEY=test_gsk_… npx tsx scripts/sandbox/toss-sbx.ts record '<the short JSON the page showed>'
 *   SBX_TOSS_SECRET_KEY=test_gsk_… npx tsx scripts/sandbox/toss-sbx.ts resume
 *
 * Input: only the page's minimal fields (case, step, orderId, paymentKey, amount, code, rnMatch, rnCount, startedAt,
 * returnedAt, method). Anything else is ignored. The secret key comes from the environment only, never printed.
 * State: `.sbx-state/<orderId>.json` (git-excluded) — every experiment is recorded before it runs and its results are
 * appended, so a session restart continues with `resume` (the expiry check runs once `returnedAt` + 10 min 30 s has
 * passed; before that `resume` prints when it is due and exits).
 * The docs test key contains "_docs_", which NAZIR's key check refuses: the provider is built with a placeholder and the
 * Authorization header is replaced in the fetch wrapper (the key format / env check is NOT verified by this script).
 *
 * approve (within 10 minutes of the return): lookup before confirm (SBX-06) → confirm (SBX-01, mId SBX-14) → same key
 *   again (SBX-03) → same key twice concurrently (SBX-04) → a DIFFERENT key (why keys are fixed) → lookup → transactions
 *   (SBX-13). NOT_FOUND-resend policy input: S06 + S03 results.
 * expire: lookup at record time → (due) lookup + confirm + lookup (SBX-07).
 * cancel-event / fail: recorded (SBX-12: failUrl parameters vs. the SDK cancel event). Every case: rnMatch (SBX-10).
 */
import { TossPaymentProvider, type FetchLike } from "../../src/server/payments/providers/toss";
import { TossTransactionSource } from "../../src/server/payments/reconciliation/toss-transactions";

const key = process.env.SBX_TOSS_SECRET_KEY ?? "";
if (!/^test_gsk_[A-Za-z0-9_]+$/.test(key)) throw new Error("SBX_TOSS_SECRET_KEY must be a TEST 결제창형 secret key (test_gsk_…)");
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";

type Exp = { case: string | null; step: string | null; orderId: string | null; paymentKey: string | null; amount: string | null; code: string | null; rnMatch: boolean | null; rnCount: number | null; startedAt: string | null; returnedAt: string | null; method: string | null };
const DIR = ".sbx-state";
const mode = process.argv[2];
const pick = (o: Record<string, unknown>): Exp => {
  const str = (k: string) => (typeof o[k] === "string" ? (o[k] as string).slice(0, 200) : null);
  return { case: str("case"), step: str("step"), orderId: str("orderId"), paymentKey: str("paymentKey"), amount: str("amount"), code: str("code"), rnMatch: typeof o.rnMatch === "boolean" ? o.rnMatch : null, rnCount: typeof o.rnCount === "number" ? o.rnCount : null, startedAt: str("startedAt"), returnedAt: str("returnedAt"), method: str("method") };
};
const file = (id: string) => `${DIR}/${id.replace(/[^A-Za-z0-9_=-]/g, "_")}.json`;
type State = { exp: Exp; results: Record<string, unknown>; done: boolean };
const read = (id: string): State | null => (existsSync(file(id)) ? (JSON.parse(readFileSync(file(id), "utf8")) as State) : null);
const write = (st: State) => { mkdirSync(DIR, { recursive: true }); writeFileSync(file(st.exp.orderId!), JSON.stringify(st, null, 2)); };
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
let out: Record<string, unknown> = {};
const step = async (name: string, fn: () => Promise<unknown>) => {
  const before = raw.length;
  try { out[name] = { mapped: await fn(), http: raw.slice(before) }; } catch (e) { out[name] = { error: String(e), http: raw.slice(before) }; }
};
const json = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x), 2);
const EXPIRE_AFTER_MS = 10 * 60_000 + 30_000;

async function runApprove(e: Exp) {
  const ci = (k: string) => ({ providerPaymentId: e.paymentKey!, merchantPaymentRef: e.orderId!, amount: BigInt(e.amount!), idempotencyKey: k });
  const k1 = `nazir-sbx-${e.orderId}`.slice(0, 64);
  await step("S06_lookup_before_confirm", () => provider.getPaymentByKey({ providerPaymentId: e.paymentKey! }));
  await step("S01_confirm", () => provider.confirm(ci(k1)));
  await step("S03_same_key_again", () => provider.confirm(ci(k1)));
  await step("S04_same_key_concurrent", () => Promise.all([provider.confirm(ci(k1)), provider.confirm(ci(k1))]));
  await step("S03b_other_key", () => provider.confirm(ci(`${k1}-other`.slice(0, 80))));
  await step("S_lookup_after", () => provider.getPaymentByKey({ providerPaymentId: e.paymentKey! }));
  const now = new Date();
  await step("S13_transactions", () => tx.fetchPage({ from: new Date(now.getTime() - 3600_000), to: now, startingAfter: null, limit: 50 }));
}

async function runExpireDue(e: Exp) {
  const k1 = `nazir-sbx-${e.orderId}`.slice(0, 64);
  await step("E7_lookup_after_10min", () => provider.getPaymentByKey({ providerPaymentId: e.paymentKey! }));
  await step("E7_confirm_after_10min", () => provider.confirm({ providerPaymentId: e.paymentKey!, merchantPaymentRef: e.orderId!, amount: BigInt(e.amount!), idempotencyKey: k1 }));
  await step("E7_lookup_after_confirm", () => provider.getPaymentByKey({ providerPaymentId: e.paymentKey! }));
}

const dueAt = (e: Exp) => (Date.parse(e.returnedAt ?? "") || 0) + EXPIRE_AFTER_MS;

async function process1(st: State) {
  out = {};
  const e = st.exp;
  const ok = e.step === "success" && !!e.paymentKey && !!e.amount && /^[1-9][0-9]{0,9}$/.test(e.amount);
  if (st.done) return;
  if (e.case === "approve" && ok) { await runApprove(e); st.done = true; }
  else if (e.case === "expire" && ok) {
    if (!st.results.E7_lookup_at_record) { await step("E7_lookup_at_record", () => provider.getPaymentByKey({ providerPaymentId: e.paymentKey! })); }
    if (Date.now() >= dueAt(e)) { await runExpireDue(e); st.done = true; }
    else out.pending = `expiry check due at ${new Date(dueAt(e)).toISOString()} — run \`resume\` then`;
  } else { out.recorded = "no PG call (cancel-event / fail / incomplete input)"; st.done = true; }
  st.results = { ...st.results, ...out };
  if (st.done) delete st.results.pending;
  write(st);
}

(async () => {
  if (mode === "record") {
    const e = pick(JSON.parse(process.argv[3] ?? "{}"));
    if (!e.orderId || !/^nzp_sbx_[A-Za-z0-9_-]{6,40}$/.test(e.orderId)) throw new Error("input needs the page's orderId (nzp_sbx_…)");
    const st = read(e.orderId) ?? { exp: e, results: {}, done: false };
    write(st);
    await process1(st);
    console.log(json(read(e.orderId)));
  } else if (mode === "resume") {
    if (!existsSync(DIR)) return console.log("nothing recorded");
    for (const f of readdirSync(DIR).filter((x) => x.endsWith(".json"))) {
      const st = JSON.parse(readFileSync(`${DIR}/${f}`, "utf8")) as State;
      if (!st.done) await process1(st);
      console.log(json({ orderId: st.exp.orderId, case: st.exp.case, done: read(st.exp.orderId!)?.done, pending: read(st.exp.orderId!)?.results.pending ?? null }));
    }
  } else throw new Error("usage: toss-sbx.ts record '<json>' | resume");
})();
