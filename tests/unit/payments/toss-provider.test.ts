/**
 * Toss HTTP adapter (src/server/payments/providers/toss.ts) with an injected fetch — no network, no real Toss key.
 * The response interpretation itself is covered by toss-mapping.test.ts / provider-contract.test.ts; here: the request
 * on the wire, the transport outcomes and that nothing secret leaks.
 */
import { describe, expect, it } from "vitest";
import { TossPaymentProvider, TossProviderConfigError, TOSS_API_BASE, type FetchLike } from "@/server/payments/providers/toss";

const SECRET = "test_gsk_FAKEonlyForTests123";
const KEY = "tgen_fake_payment_key_01";
const REF = "nzpay_AbCdEf0123456789xyz";
const INPUT = { providerPaymentId: KEY, merchantPaymentRef: REF, amount: BigInt(55000), idempotencyKey: "nazir-pay-attempt-0001" };

const done = (o: Record<string, unknown> = {}) =>
  JSON.stringify({
    paymentKey: KEY,
    orderId: REF,
    mId: "tosspayments",
    status: "DONE",
    currency: "KRW",
    method: "카드",
    totalAmount: 55000,
    approvedAt: "2026-11-29T12:00:00+09:00",
    lastTransactionKey: "txrd_fake_1",
    card: { issuerCode: "41" },
    easyPay: null,
    ...o,
  });

type Call = { url: string; init: Parameters<FetchLike>[1] };
function fakeFetch(respond: (c: Call) => Promise<{ status: number; body: string }> | { status: number; body: string }) {
  const calls: Call[] = [];
  const f: FetchLike = async (url, init) => {
    const c = { url, init };
    calls.push(c);
    const r = await respond(c);
    return { status: r.status, text: async () => r.body };
  };
  return { f, calls };
}

describe("TossPaymentProvider", () => {
  it("refuses a non-결제창형 or malformed secret key at construction (no request is ever built)", () => {
    for (const k of ["test_sk_abc", "live_ck_abc", "", "gsk_abc"]) expect(() => new TossPaymentProvider({ secretKey: k })).toThrow(TossProviderConfigError);
    expect(() => new TossPaymentProvider({ secretKey: "live_gsk_abc" })).not.toThrow();
  });

  it("confirm: POST /v1/payments/confirm with Basic auth, the caller's fixed Idempotency-Key and the SERVER amount", async () => {
    const { f, calls } = fakeFetch(() => ({ status: 200, body: done() }));
    const r = await new TossPaymentProvider({ secretKey: SECRET, fetch: f }).confirm(INPUT);
    expect(r.kind).toBe("APPROVED");
    expect(calls).toHaveLength(1);
    const { url, init } = calls[0];
    expect(url).toBe(`${TOSS_API_BASE}/v1/payments/confirm`);
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe(`Basic ${Buffer.from(`${SECRET}:`).toString("base64")}`);
    expect(init.headers["Idempotency-Key"]).toBe("nazir-pay-attempt-0001");
    expect(init.redirect).toBe("error");
    expect(init.cache).toBe("no-store");
    expect(JSON.parse(init.body!)).toEqual({ paymentKey: KEY, orderId: REF, amount: 55000 });
  });

  it("confirm retry sends the SAME Idempotency-Key (one key per attempt)", async () => {
    const { f, calls } = fakeFetch(() => ({ status: 200, body: done() }));
    const p = new TossPaymentProvider({ secretKey: SECRET, fetch: f });
    await p.confirm(INPUT);
    await p.confirm(INPUT);
    expect(calls.map((c) => c.init.headers["Idempotency-Key"])).toEqual(["nazir-pay-attempt-0001", "nazir-pay-attempt-0001"]);
  });

  it("documented refusal → DECLINED; 409 processing / 429 / 5xx / unknown codes → INDETERMINATE (never a failure)", async () => {
    const cases: [number, string, string][] = [
      [400, JSON.stringify({ code: "REJECT_CARD_PAYMENT", message: "한도초과" }), "DECLINED"],
      [409, JSON.stringify({ code: "IDEMPOTENT_REQUEST_PROCESSING", message: "processing" }), "INDETERMINATE"],
      [400, JSON.stringify({ code: "ALREADY_PROCESSED_PAYMENT", message: "x" }), "INDETERMINATE"],
      [429, "{}", "INDETERMINATE"],
      [500, JSON.stringify({ code: "FAILED_PAYMENT_INTERNAL_SYSTEM_PROCESSING" }), "INDETERMINATE"],
      [400, JSON.stringify({ code: "SOME_NEW_CODE" }), "INDETERMINATE"],
      [200, "not json", "INDETERMINATE"],
    ];
    for (const [status, body, kind] of cases) {
      const { f } = fakeFetch(() => ({ status, body }));
      expect((await new TossPaymentProvider({ secretKey: SECRET, fetch: f }).confirm(INPUT)).kind).toBe(kind);
    }
  });

  it("a 200 for another paymentKey / orderId is not an approval (response_mismatch)", async () => {
    const { f } = fakeFetch(() => ({ status: 200, body: done({ orderId: "nzpay_someone_else_9999" }) }));
    expect(await new TossPaymentProvider({ secretKey: SECRET, fetch: f }).confirm(INPUT)).toEqual({ kind: "INDETERMINATE", reason: "response_mismatch" });
  });

  it("timeout → INDETERMINATE(timeout); transport error → INDETERMINATE; the body read is inside the timeout", async () => {
    const hang: FetchLike = (_u, init) =>
      new Promise((_res, rej) => init.signal.addEventListener("abort", () => rej(new Error("aborted"))));
    expect(await new TossPaymentProvider({ secretKey: SECRET, fetch: hang, confirmTimeoutMs: 20 }).confirm(INPUT)).toMatchObject({ kind: "INDETERMINATE", reason: "timeout" });
    const broken: FetchLike = async () => {
      throw new TypeError("network down");
    };
    expect((await new TossPaymentProvider({ secretKey: SECRET, fetch: broken }).confirm(INPUT)).kind).toBe("INDETERMINATE");
    const slowBody: FetchLike = async (_u, init) => ({
      status: 200,
      text: () => new Promise((_res, rej) => init.signal.addEventListener("abort", () => rej(new Error("aborted")))),
    });
    expect(await new TossPaymentProvider({ secretKey: SECRET, fetch: slowBody, confirmTimeoutMs: 20 }).confirm(INPUT)).toMatchObject({ kind: "INDETERMINATE", reason: "timeout" });
  });

  it("lookup: GET /v1/payments/{encoded key}, Basic auth, no body; 404 NOT_FOUND_PAYMENT → NOT_FOUND; DONE → APPROVED", async () => {
    const { f, calls } = fakeFetch((c) => (c.url.endsWith(encodeURIComponent(KEY)) ? { status: 200, body: done() } : { status: 404, body: JSON.stringify({ code: "NOT_FOUND_PAYMENT" }) }));
    const p = new TossPaymentProvider({ secretKey: SECRET, fetch: f });
    expect((await p.getPaymentByKey({ providerPaymentId: KEY })).kind).toBe("APPROVED");
    expect((await p.getPaymentByKey({ providerPaymentId: "tgen_other_key_02" })).kind).toBe("NOT_FOUND");
    expect(calls[0]).toMatchObject({ url: `${TOSS_API_BASE}/v1/payments/${encodeURIComponent(KEY)}`, init: { method: "GET", body: null } });
  });

  it("malformed input throws before any network call; results never contain the secret key", async () => {
    const { f, calls } = fakeFetch(() => ({ status: 200, body: done() }));
    const p = new TossPaymentProvider({ secretKey: SECRET, fetch: f });
    await expect(p.confirm({ ...INPUT, merchantPaymentRef: "bad ref" })).rejects.toThrow();
    expect(calls).toHaveLength(0);
    const r = await p.confirm(INPUT);
    expect(JSON.stringify(r, (_k, v) => (typeof v === "bigint" ? v.toString() : v))).not.toContain(SECRET);
  });
});
