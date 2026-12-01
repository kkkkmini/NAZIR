/**
 * Mock PaymentProvider (Step 6 unit 1): environment guard (A-024, D-013) and deterministic fault injection.
 * Scenario numbers follow the unit instructions §7 (1–12).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FixedClock } from "@/server/lib/clock";
import { MOCK_AUTH_VALIDITY_MS, MOCK_MERCHANT_ID, MockPaymentProvider, MockPaymentProviderNotAllowedError, type MockAuthorization } from "@/server/payments/providers/mock";
import { PaymentProviderInputError, type ConfirmPaymentInput } from "@/server/payments/providers/types";

const T0 = "2026-11-27T12:00:00.000Z";
const AUTH: MockAuthorization = {
  providerPaymentId: "mock_pk_0001",
  merchantPaymentRef: "nzp_mock_order_ref_0001",
  amount: BigInt(55000),
  method: { methodType: "CARD", methodRaw: "카드", cardCompany: "SHINHAN" },
};
const CONFIRM: ConfirmPaymentInput = {
  providerPaymentId: AUTH.providerPaymentId,
  merchantPaymentRef: AUTH.merchantPaymentRef,
  amount: AUTH.amount,
  idempotencyKey: "nazir-confirm-0000-0000-0000-000000000001",
};
const OTHER_KEY = "nazir-confirm-0000-0000-0000-000000000002";

let clock: FixedClock;
let mock: MockPaymentProvider;
beforeEach(async () => {
  clock = new FixedClock(T0);
  mock = new MockPaymentProvider("test", clock);
  await mock.control.authorize(AUTH);
});

describe("environment guard (A-024, D-013)", () => {
  it.each(["staging", "production", "", "PRODUCTION", "dev"])("refuses to exist in %j", (env) => {
    expect(() => new MockPaymentProvider(env, new FixedClock(T0))).toThrow(MockPaymentProviderNotAllowedError);
  });
  it.each(["local", "test"])("works in %s", (env) => {
    expect(new MockPaymentProvider(env, new FixedClock(T0)).name).toBe("MOCK");
  });
});

describe("confirm", () => {
  it("1. approves an authenticated payment with deterministic facts", async () => {
    const r = await mock.confirm(CONFIRM);
    expect(r).toEqual({
      kind: "APPROVED",
      payment: {
        providerPaymentId: AUTH.providerPaymentId,
        merchantPaymentRef: AUTH.merchantPaymentRef,
        merchantId: MOCK_MERCHANT_ID,
        approvedAmount: BigInt(55000),
        currency: "KRW",
        approvedAt: new Date(T0),
        pgTransactionId: "mock_tx_000001",
        methodType: "CARD",
        methodRaw: "카드",
        cardCompany: "SHINHAN",
        easyPayProvider: null,
        unmapped: [],
      },
    });
    expect(mock.control.pgState(AUTH.providerPaymentId)).toBe("DONE");
  });

  it("2. explicit decline → DECLINED, the PG keeps it ABORTED", async () => {
    mock.control.queueConfirm({ kind: "decline", code: "REJECT_CARD_PAYMENT" });
    expect(await mock.confirm(CONFIRM)).toEqual({ kind: "DECLINED", code: "REJECT_CARD_PAYMENT" });
    expect(mock.control.pgState(AUTH.providerPaymentId)).toBe("ABORTED");
    // the same key replays the first answer
    expect(await mock.confirm(CONFIRM)).toEqual({ kind: "DECLINED", code: "REJECT_CARD_PAYMENT" });
  });

  it("3. network error before sending → INDETERMINATE, nothing processed, a retry approves", async () => {
    mock.control.queueConfirm({ kind: "transport_error" });
    expect(await mock.confirm(CONFIRM)).toEqual({ kind: "INDETERMINATE", reason: "transport_error" });
    expect(mock.control.pgState(AUTH.providerPaymentId)).toBe("AUTH_ONLY");
    expect((await mock.confirm(CONFIRM)).kind).toBe("APPROVED");
  });

  it("4 + 7. processed but response lost → INDETERMINATE; retry with the SAME key returns the original approval", async () => {
    mock.control.queueConfirm({ kind: "lost_response" });
    expect(await mock.confirm(CONFIRM)).toEqual({ kind: "INDETERMINATE", reason: "timeout" });
    expect(mock.control.pgState(AUTH.providerPaymentId)).toBe("DONE");
    clock.advance(30_000);
    const retry = await mock.confirm(CONFIRM);
    expect(retry.kind).toBe("APPROVED");
    expect(retry.kind === "APPROVED" && retry.payment.approvedAt).toEqual(new Date(T0)); // the first answer, not a new one
    expect(retry.kind === "APPROVED" && retry.payment.pgTransactionId).toBe("mock_tx_000001");
  });

  it("4b. a NEW key after a lost approval cannot approve twice → INDETERMINATE(already_processed)", async () => {
    mock.control.queueConfirm({ kind: "lost_response" });
    await mock.confirm(CONFIRM);
    expect(await mock.confirm({ ...CONFIRM, idempotencyKey: OTHER_KEY })).toEqual({ kind: "INDETERMINATE", reason: "already_processed" });
  });

  it("5. timeout without processing → INDETERMINATE(timeout), the PG still waits for approval", async () => {
    mock.control.queueConfirm({ kind: "timeout_unprocessed" });
    expect(await mock.confirm(CONFIRM)).toEqual({ kind: "INDETERMINATE", reason: "timeout" });
    expect(mock.control.pgState(AUTH.providerPaymentId)).toBe("AUTH_ONLY");
  });

  it("6. 5xx → INDETERMINATE(server_error), never DECLINED", async () => {
    mock.control.queueConfirm({ kind: "server_error" });
    expect(await mock.confirm(CONFIRM)).toEqual({ kind: "INDETERMINATE", reason: "server_error" });
  });

  it("8. 'still processing' (409-like) and 429 → INDETERMINATE; a later retry with the same key resolves", async () => {
    mock.control.queueConfirm({ kind: "processing" }, { kind: "rate_limited" });
    expect(await mock.confirm(CONFIRM)).toEqual({ kind: "INDETERMINATE", reason: "processing" });
    expect(await mock.confirm(CONFIRM)).toEqual({ kind: "INDETERMINATE", reason: "rate_limited" });
    expect((await mock.confirm(CONFIRM)).kind).toBe("APPROVED");
  });

  it("11. duplicate concurrent confirms approve exactly once and agree", async () => {
    const results = await Promise.all([mock.confirm(CONFIRM), mock.confirm(CONFIRM), mock.confirm(CONFIRM)]);
    expect(results.every((r) => r.kind === "APPROVED")).toBe(true);
    expect(new Set(results.map((r) => (r.kind === "APPROVED" ? r.payment.pgTransactionId : null)))).toEqual(new Set(["mock_tx_000001"]));
    expect(mock.control.confirmCalls).toBe(3);
  });

  it("11b. concurrent confirms with DIFFERENT keys still approve once (the others are INDETERMINATE, not a second charge)", async () => {
    const [a, b] = await Promise.all([mock.confirm(CONFIRM), mock.confirm({ ...CONFIRM, idempotencyKey: OTHER_KEY })]);
    expect(a.kind).toBe("APPROVED");
    expect(b).toEqual({ kind: "INDETERMINATE", reason: "already_processed" });
  });

  it("12. out-of-order responses: the first call is answered last, both carry the same approval", async () => {
    let release!: () => void;
    mock.control.queueConfirm({ kind: "delayed", release: new Promise<void>((r) => (release = r)) });
    const order: string[] = [];
    const first = mock.confirm(CONFIRM).then((r) => (order.push("first"), r));
    const second = await mock.confirm(CONFIRM).then((r) => (order.push("second"), r));
    release();
    const firstResult = await first;
    expect(order).toEqual(["second", "first"]);
    expect(firstResult).toEqual(second);
    expect(second.kind).toBe("APPROVED");
  });

  it("authentication older than 10 minutes cannot be approved; it is NOT reported as a decline", async () => {
    clock.advance(MOCK_AUTH_VALIDITY_MS);
    expect(await mock.confirm(CONFIRM)).toEqual({ kind: "INDETERMINATE", reason: "not_found" });
    expect(mock.control.pgState(AUTH.providerPaymentId)).toBe("EXPIRED");
  });

  it("an unknown paymentKey or mismatching orderId/amount is never approved", async () => {
    expect(await mock.confirm({ ...CONFIRM, providerPaymentId: "mock_pk_unknown" })).toEqual({ kind: "INDETERMINATE", reason: "not_found" });
    expect(await mock.confirm({ ...CONFIRM, amount: BigInt(1), idempotencyKey: OTHER_KEY })).toEqual({ kind: "INDETERMINATE", reason: "unclassified" });
    expect(mock.control.pgState(AUTH.providerPaymentId)).toBe("AUTH_ONLY");
  });

  it("reports an approved amount that differs from the request as a fact (the domain decides EXCESS)", async () => {
    await mock.control.authorize({ ...AUTH, providerPaymentId: "mock_pk_0002", approvedAmountOverride: BigInt(50000) });
    const r = await mock.confirm({ ...CONFIRM, providerPaymentId: "mock_pk_0002" });
    expect(r.kind === "APPROVED" && r.payment.approvedAmount).toBe(BigInt(50000));
  });

  it("reports a disallowed method with its raw label and no card/easy-pay detail", async () => {
    await mock.control.authorize({
      ...AUTH,
      providerPaymentId: "mock_pk_0003",
      method: { methodType: "DISALLOWED", methodRaw: "가상계좌", cardCompany: "SHINHAN" },
    });
    const r = await mock.confirm({ ...CONFIRM, providerPaymentId: "mock_pk_0003" });
    expect(r.kind === "APPROVED" && r.payment).toMatchObject({ methodType: "DISALLOWED", methodRaw: "가상계좌", cardCompany: null, easyPayProvider: null });
  });

  it("rejects malformed input as a programming error before touching the simulated PG", async () => {
    await expect(mock.confirm({ ...CONFIRM, amount: BigInt(0) })).rejects.toThrow(PaymentProviderInputError);
    await expect(mock.confirm({ ...CONFIRM, idempotencyKey: "short" })).rejects.toThrow(PaymentProviderInputError);
    expect(mock.control.confirmCalls).toBe(0);
  });
});

describe("idempotency key bound to its payment (review fix: Medium #1)", () => {
  const B: MockAuthorization = { ...AUTH, providerPaymentId: "mock_pk_B001", merchantPaymentRef: "nzp_mock_order_ref_B001" };
  beforeEach(async () => {
    await mock.control.authorize(B);
    expect((await mock.confirm(CONFIRM)).kind).toBe("APPROVED"); // payment A approved under CONFIRM.idempotencyKey
  });

  it("IK-1 same input + same key reuses the stored answer", async () => {
    const again = await mock.confirm(CONFIRM);
    expect(again.kind === "APPROVED" && again.payment.pgTransactionId).toBe("mock_tx_000001");
  });

  it.each([
    ["IK-2 another paymentKey", { providerPaymentId: B.providerPaymentId }],
    ["IK-3 another orderId", { merchantPaymentRef: B.merchantPaymentRef }],
    ["IK-4 another amount", { amount: BigInt(56000) }],
    ["IK-2+3 another payment entirely", { providerPaymentId: B.providerPaymentId, merchantPaymentRef: B.merchantPaymentRef }],
  ])("%s with the same key → INDETERMINATE(response_mismatch), no reuse of A's approval", async (_n, over) => {
    expect(await mock.confirm({ ...CONFIRM, ...over })).toEqual({ kind: "INDETERMINATE", reason: "response_mismatch" });
  });

  it("IK-5 a mismatched replay changes neither payment: B stays approvable, A keeps its approval", async () => {
    await mock.confirm({ ...CONFIRM, providerPaymentId: B.providerPaymentId, merchantPaymentRef: B.merchantPaymentRef });
    expect(mock.control.pgState(B.providerPaymentId)).toBe("AUTH_ONLY");
    expect(mock.control.pgState(AUTH.providerPaymentId)).toBe("DONE");
    expect(await mock.getPaymentByKey({ providerPaymentId: B.providerPaymentId })).toMatchObject({ kind: "REPORTED", state: "AUTH_ONLY" });
    const a = await mock.getPaymentByKey({ providerPaymentId: AUTH.providerPaymentId });
    expect(a.kind === "APPROVED" && a.payment.pgTransactionId).toBe("mock_tx_000001");
    // B approves normally under its own key, as a separate PG transaction
    const b = await mock.confirm({ ...CONFIRM, providerPaymentId: B.providerPaymentId, merchantPaymentRef: B.merchantPaymentRef, idempotencyKey: OTHER_KEY });
    expect(b.kind === "APPROVED" && b.payment.pgTransactionId).toBe("mock_tx_000002");
    // and A's key still replays A's answer
    const replay = await mock.confirm(CONFIRM);
    expect(replay.kind === "APPROVED" && replay.payment.providerPaymentId).toBe(AUTH.providerPaymentId);
  });
});

describe("returned objects are copies (review fix: Low)", () => {
  it("mutating a confirm or lookup result changes neither the stored idempotent answer nor later lookups", async () => {
    const r = await mock.confirm(CONFIRM);
    if (r.kind !== "APPROVED") throw new Error("expected APPROVED");
    r.payment.unmapped.push({ field: "x", reason: "missing" });
    r.payment.approvedAt!.setTime(0);
    r.payment.approvedAmount = BigInt(1);
    r.payment.methodRaw = "변조";

    const replay = await mock.confirm(CONFIRM);
    const lookup = await mock.getPaymentByKey({ providerPaymentId: AUTH.providerPaymentId });
    for (const x of [replay, lookup]) {
      expect(x.kind).toBe("APPROVED");
      if (x.kind !== "APPROVED") continue;
      expect(x.payment.unmapped).toEqual([]);
      expect(x.payment.approvedAt).toEqual(new Date(T0));
      expect(x.payment.approvedAmount).toBe(BigInt(55000));
      expect(x.payment.methodRaw).toBe("카드");
    }
    if (lookup.kind === "APPROVED") {
      lookup.payment.unmapped.push({ field: "y", reason: "missing" });
      const again = await mock.getPaymentByKey({ providerPaymentId: AUTH.providerPaymentId });
      expect(again.kind === "APPROVED" && again.payment.unmapped).toEqual([]);
    }
  });

  it("two results for the same approval are equal but not the same objects", async () => {
    const a = await mock.confirm(CONFIRM);
    const b = await mock.confirm(CONFIRM);
    expect(b).toEqual(a);
    if (a.kind === "APPROVED" && b.kind === "APPROVED") {
      expect(b.payment).not.toBe(a.payment);
      expect(b.payment.unmapped).not.toBe(a.payment.unmapped);
      expect(b.payment.approvedAt).not.toBe(a.payment.approvedAt);
    }
  });
});

describe("getPaymentByKey", () => {
  it("9. APPROVED after approval, with the same facts confirm returned", async () => {
    const c = await mock.confirm(CONFIRM);
    expect(await mock.getPaymentByKey({ providerPaymentId: AUTH.providerPaymentId })).toEqual(c);
  });

  it("reports AUTH_ONLY / ABORTED / EXPIRED as facts", async () => {
    expect(await mock.getPaymentByKey({ providerPaymentId: AUTH.providerPaymentId })).toMatchObject({ kind: "REPORTED", state: "AUTH_ONLY" });
    clock.advance(MOCK_AUTH_VALIDITY_MS);
    expect(await mock.getPaymentByKey({ providerPaymentId: AUTH.providerPaymentId })).toMatchObject({ kind: "REPORTED", state: "EXPIRED" });
    await mock.control.authorize({ ...AUTH, providerPaymentId: "mock_pk_0004" });
    mock.control.queueConfirm({ kind: "decline", code: "REJECT_CARD_COMPANY" });
    await mock.confirm({ ...CONFIRM, providerPaymentId: "mock_pk_0004" });
    expect(await mock.getPaymentByKey({ providerPaymentId: "mock_pk_0004" })).toMatchObject({ kind: "REPORTED", state: "ABORTED" });
  });

  it("10. NOT_FOUND / UNREADABLE / timeout / transport / 5xx / 429", async () => {
    expect(await mock.getPaymentByKey({ providerPaymentId: "mock_pk_unknown" })).toEqual({ kind: "NOT_FOUND" });
    mock.control.queueLookup(
      { kind: "not_found" },
      { kind: "unreadable" },
      { kind: "timeout" },
      { kind: "transport_error" },
      { kind: "server_error" },
      { kind: "rate_limited" },
    );
    const k = { providerPaymentId: AUTH.providerPaymentId };
    expect(await mock.getPaymentByKey(k)).toEqual({ kind: "NOT_FOUND" });
    expect(await mock.getPaymentByKey(k)).toEqual({ kind: "UNREADABLE", reason: "mock_unreadable" });
    expect(await mock.getPaymentByKey(k)).toEqual({ kind: "INDETERMINATE", reason: "timeout" });
    expect(await mock.getPaymentByKey(k)).toEqual({ kind: "INDETERMINATE", reason: "transport_error" });
    expect(await mock.getPaymentByKey(k)).toEqual({ kind: "INDETERMINATE", reason: "server_error" });
    expect(await mock.getPaymentByKey(k)).toEqual({ kind: "INDETERMINATE", reason: "rate_limited" });
    expect(mock.control.pendingFaults()).toBe(0);
  });
});

describe("determinism and hygiene", () => {
  it("the same script on two fresh instances gives identical results", async () => {
    const run = async () => {
      const m = new MockPaymentProvider("test", new FixedClock(T0));
      await m.control.authorize(AUTH);
      m.control.queueConfirm({ kind: "server_error" }, { kind: "lost_response" });
      const out = [];
      for (let i = 0; i < 3; i++) out.push(await m.confirm(CONFIRM));
      out.push(await m.getPaymentByKey({ providerPaymentId: AUTH.providerPaymentId }));
      return out;
    };
    expect(await run()).toEqual(await run());
  });

  describe("logs nothing", () => {
    const spies: ReturnType<typeof vi.spyOn>[] = [];
    beforeEach(() => {
      for (const m of ["log", "info", "warn", "error", "debug"] as const) spies.push(vi.spyOn(console, m).mockImplementation(() => {}));
    });
    afterEach(() => {
      for (const s of spies.splice(0)) s.mockRestore();
    });
    it("no console output for any outcome (payment keys, refs and amounts stay out of logs)", async () => {
      mock.control.queueConfirm({ kind: "server_error" }, { kind: "decline", code: "REJECT_CARD_PAYMENT" });
      await mock.confirm(CONFIRM);
      await mock.confirm(CONFIRM);
      await mock.getPaymentByKey({ providerPaymentId: AUTH.providerPaymentId });
      for (const s of spies) expect(s).not.toHaveBeenCalled();
    });
  });
});


it("isolates faults by payment key even when the unrelated checkout calls first",async()=>{
 const other={...AUTH,providerPaymentId:"mock_pk_concurrent",merchantPaymentRef:"nzp_mock_order_concurrent"};
 await mock.control.authorize(other);
 mock.control.queueConfirmFor(AUTH.providerPaymentId,{kind:"decline",code:"REJECT_CARD_PAYMENT"});
 const [b,a]=await Promise.all([mock.confirm({...CONFIRM,providerPaymentId:other.providerPaymentId,merchantPaymentRef:other.merchantPaymentRef,idempotencyKey:OTHER_KEY}),mock.confirm(CONFIRM)]);
 expect(b.kind).toBe("APPROVED");expect(a).toEqual({kind:"DECLINED",code:"REJECT_CARD_PAYMENT"});
 expect(mock.control.pgState(other.providerPaymentId)).toBe("DONE");
 expect(mock.control.pgState(AUTH.providerPaymentId)).toBe("ABORTED");
 mock.control.queueLookupFor(AUTH.providerPaymentId,{kind:"timeout"});
 const [readB,readA]=await Promise.all([mock.getPaymentByKey({providerPaymentId:other.providerPaymentId}),mock.getPaymentByKey({providerPaymentId:AUTH.providerPaymentId})]);
 expect(readB.kind).toBe("APPROVED");expect(readA).toEqual({kind:"INDETERMINATE",reason:"timeout"});
 expect(mock.control.pendingFaults()).toBe(0);
});
