/**
 * TP-01~TP-12 (Step 6 unit 5) — Toss HTTP adapter around the pure mapping: request shape, Basic auth, fixed
 * idempotency key, timeout / transport / 5xx / 401 / unreadable / oversized answers, no secret in errors, gsk only.
 * The network is a stubbed fetch (no PG).
 */
import { describe, expect, it } from "vitest";
import { TOSS_API_BASE, TossPaymentProvider, TossProviderConfigError, type FetchLike } from "@/server/payments/providers/toss";
import type { ConfirmPaymentInput } from "@/server/payments/providers/types";

const SECRET = "test_gsk_fixture_only_not_a_real_key";
const INPUT: ConfirmPaymentInput = {
  providerPaymentId: "tgen_20261129abcdefghijkl",
  merchantPaymentRef: "nzp_4fJq9wX2kLmN8pR3sT6vY1zA",
  amount: BigInt(110000),
  idempotencyKey: "nazir-confirm-6f1c2a9e-1b7d-4c3e-9a8f-2d5e7b0c4a11",
};
const done = (over: Record<string, unknown> = {}) => ({
  paymentKey: INPUT.providerPaymentId,
  orderId: INPUT.merchantPaymentRef,
  mId: "tosspayments",
  currency: "KRW",
  method: "카드",
  totalAmount: 110000,
  status: "DONE",
  approvedAt: "2026-11-29T21:00:05+09:00",
  lastTransactionKey: "txrd_a01jxyz0123456789",
  card: { issuerCode: "41" },
  easyPay: null,
  ...over,
});

interface Call {
  url: string;
  init: RequestInit;
}
function stub(reply: (c: Call) => Promise<Response> | Response) {
  const calls: Call[] = [];
  const f: FetchLike = async (url, init) => {
    const c = { url, init };
    calls.push(c);
    return reply(c);
  };
  return { f, calls };
}
const json = (status: number, body: unknown) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const provider = (f: FetchLike, o: { confirmTimeoutMs?: number } = {}) => new TossPaymentProvider({ secretKey: SECRET, fetch: f, ...o });

describe("Toss adapter — request", () => {
  it("TP-01 confirm: fixed base URL, POST /v1/payments/confirm, Basic auth of gsk, the attempt's idempotency key, DB values", async () => {
    const { f, calls } = stub(() => json(200, done()));
    const r = await provider(f).confirm(INPUT);
    expect(r.kind).toBe("APPROVED");
    expect(calls).toHaveLength(1);
    const c = calls[0];
    expect(c.url).toBe(`${TOSS_API_BASE}/v1/payments/confirm`);
    expect(c.init.method).toBe("POST");
    expect(c.init.redirect).toBe("error");
    const h = c.init.headers as Record<string, string>;
    expect(h.Authorization).toBe(`Basic ${Buffer.from(`${SECRET}:`).toString("base64")}`);
    expect(h["Idempotency-Key"]).toBe(INPUT.idempotencyKey);
    expect(JSON.parse(c.init.body as string)).toEqual({ paymentKey: INPUT.providerPaymentId, orderId: INPUT.merchantPaymentRef, amount: 110000 });
  });
  it("TP-02 lookup by payment key only (never the orderId lookup a gsk key cannot call)", async () => {
    const { f, calls } = stub(() => json(200, done()));
    const r = await provider(f).getPaymentByKey({ providerPaymentId: INPUT.providerPaymentId });
    expect(r.kind).toBe("APPROVED");
    expect(calls[0].url).toBe(`${TOSS_API_BASE}/v1/payments/${INPUT.providerPaymentId}`);
    expect(calls[0].url).not.toContain("/orders/");
    expect(calls[0].init.method).toBe("GET");
  });
  it("TP-03 only 결제창형 gsk keys; bad timeouts refused; errors never contain the key", () => {
    for (const k of ["test_sk_abc", "live_sk_abc", "test_gck_abc", "", "gsk"]) expect(() => new TossPaymentProvider({ secretKey: k })).toThrow(TossProviderConfigError);
    expect(() => new TossPaymentProvider({ secretKey: SECRET, confirmTimeoutMs: 10 })).toThrow(TossProviderConfigError);
    try {
      new TossPaymentProvider({ secretKey: "test_sk_SECRETVALUE" });
    } catch (e) {
      expect(String(e)).not.toContain("SECRETVALUE");
    }
  });
});

describe("Toss adapter — classification (APPROVED / DECLINED / INDETERMINATE)", () => {
  it("TP-04 documented decline code on 4xx → DECLINED with the code", async () => {
    const { f } = stub(() => json(400, { code: "REJECT_CARD_PAYMENT", message: "한도초과 혹은 잔액부족으로 결제에 실패했습니다." }));
    expect(await provider(f).confirm(INPUT)).toMatchObject({ kind: "DECLINED", code: "REJECT_CARD_PAYMENT" });
  });
  it("TP-05 4xx that is not a documented refusal is NOT a decline (already processed, unknown code, 401, unreadable)", async () => {
    for (const [status, body, reason] of [
      [400, { code: "ALREADY_PROCESSED_PAYMENT", message: "x" }, "already_processed"],
      [400, { code: "SOMETHING_NEW", message: "x" }, "unclassified"],
      [401, { code: "UNAUTHORIZED_KEY", message: "x" }, undefined],
      [400, "<html>", "unreadable"],
      [404, { code: "NOT_FOUND_PAYMENT_SESSION", message: "x" }, undefined],
    ] as const) {
      const { f } = stub(() => json(status, body));
      const r = await provider(f).confirm(INPUT);
      expect(r.kind).toBe("INDETERMINATE");
      if (reason) expect(r).toMatchObject({ reason });
    }
  });
  it("TP-06 5xx and 429 → INDETERMINATE", async () => {
    expect(await provider(stub(() => json(500, { code: "FAILED_PAYMENT_INTERNAL_SYSTEM_PROCESSING" })).f).confirm(INPUT)).toMatchObject({ kind: "INDETERMINATE", reason: "server_error" });
    expect(await provider(stub(() => json(503, "")).f).confirm(INPUT)).toMatchObject({ kind: "INDETERMINATE", reason: "server_error" });
    expect(await provider(stub(() => json(429, {})).f).confirm(INPUT)).toMatchObject({ kind: "INDETERMINATE", reason: "rate_limited" });
  });
  it("TP-07 transport error → INDETERMINATE transport_error", async () => {
    const { f } = stub(() => {
      throw new TypeError("fetch failed");
    });
    expect(await provider(f).confirm(INPUT)).toEqual({ kind: "INDETERMINATE", reason: "transport_error" });
  });
  it("TP-08 no answer within the confirm timeout → INDETERMINATE timeout (the PG may have approved)", async () => {
    const { f } = stub(
      (c) =>
        new Promise<Response>((_, reject) => {
          c.init.signal!.addEventListener("abort", () => reject(c.init.signal!.reason));
        }),
    );
    const t0 = Date.now();
    expect(await provider(f, { confirmTimeoutMs: 1000 }).confirm(INPUT)).toEqual({ kind: "INDETERMINATE", reason: "timeout" });
    expect(Date.now() - t0).toBeGreaterThanOrEqual(900);
  });
  it("TP-09 200 for another payment / reference, or a non-DONE payment → INDETERMINATE, never APPROVED", async () => {
    expect(await provider(stub(() => json(200, done({ paymentKey: "tgen_other_key_000000" }))).f).confirm(INPUT)).toMatchObject({ kind: "INDETERMINATE", reason: "response_mismatch" });
    expect(await provider(stub(() => json(200, done({ orderId: "nzp_someoneElseRef0000000A" }))).f).confirm(INPUT)).toMatchObject({ kind: "INDETERMINATE", reason: "response_mismatch" });
    expect(await provider(stub(() => json(200, done({ status: "IN_PROGRESS" }))).f).confirm(INPUT)).toMatchObject({ kind: "INDETERMINATE" });
    expect(await provider(stub(() => json(200, "not json")).f).confirm(INPUT)).toMatchObject({ kind: "INDETERMINATE", reason: "unreadable" });
  });
  it("TP-10 oversized body is not parsed (unreadable → INDETERMINATE)", async () => {
    const big = JSON.stringify(done({ pad: "x".repeat(300 * 1024) }));
    expect(await provider(stub(() => new Response(big, { status: 200 })).f).confirm(INPUT)).toMatchObject({ kind: "INDETERMINATE" });
  });
  it("TP-11 approval facts are normalised, the amount is NOT compared here (domain's job)", async () => {
    const r = await provider(stub(() => json(200, done({ totalAmount: 99000 }))).f).confirm(INPUT);
    expect(r.kind).toBe("APPROVED");
    if (r.kind === "APPROVED") expect(r.payment).toMatchObject({ approvedAmount: BigInt(99000), merchantId: "tosspayments", cardCompany: "SHINHAN", methodType: "CARD", pgTransactionId: "txrd_a01jxyz0123456789" });
  });
  it("TP-12 malformed input is a caller bug (throws) and never reaches the network", async () => {
    const { f, calls } = stub(() => json(200, done()));
    await expect(provider(f).confirm({ ...INPUT, idempotencyKey: "short" })).rejects.toThrow();
    await expect(provider(f).confirm({ ...INPUT, amount: BigInt(0) })).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });
});

describe("Toss cancellation evidence", () => {
  const input = {paymentKey: INPUT.providerPaymentId, merchantRef: INPUT.merchantPaymentRef};
  const payload = done({status:"PARTIAL_CANCELED", cancels:[
    {transactionKey:"cancel-1",cancelAmount:40000,cancelStatus:"DONE"},
    {transactionKey:"cancel-2",cancelAmount:70000,cancelStatus:"PENDING"},
  ]});
  const lookup = (body: unknown, mids = ["tosspayments"]) =>
    new TossPaymentProvider({secretKey:SECRET,fetch:async()=>Response.json(body)}).lookupCancellation(input,mids);

  it("maps only a completed cancellation to successful evidence", async()=>{
    expect(await lookup(payload)).toMatchObject({kind:"OBSERVED",merchantVerified:true,cancels:[
      {id:"cancel-1",amount:BigInt(40000),state:"SUCCEEDED"},
      {id:"cancel-2",amount:BigInt(70000),state:"UNKNOWN"},
    ]});
  });

  it.each([
    {mId:"different"},
    {orderId:"different"},
    {paymentKey:"different"},
    {currency:"USD"},
    {status:"DONE"},
    {cancels:[{transactionKey:"cancel-1",cancelAmount:0,cancelStatus:"DONE"}]},
  ])("rejects mismatched or malformed observations %#", async override=>{
    expect(await lookup({...payload,...override})).toEqual({kind:"UNAVAILABLE"});
  });

  it("requires a configured merchant allowlist", async()=>{
    expect(await lookup(payload,[])).toEqual({kind:"UNAVAILABLE"});
  });
});
