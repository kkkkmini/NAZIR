/**
 * PaymentProvider contract (Step 6 unit 1): the SAME expectations run against
 *   - MockPaymentProvider, and
 *   - the Toss pure mapping (toss-mapping.ts) wired to an in-test fake Toss API that answers with documented Toss
 *     payloads/error codes. That harness lives only in this file; it is not a Toss adapter and makes no network call.
 * A provider that passes these cases can be used by the payment domain without knowing which PG is behind it.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { FixedClock } from "@/server/lib/clock";
import { MockPaymentProvider } from "@/server/payments/providers/mock";
import {
  buildTossConfirmRequest,
  buildTossLookupRequest,
  interpretTossConfirmResponse,
  interpretTossLookupResponse,
  type TossHttpOutcome,
} from "@/server/payments/providers/toss-mapping";
import {
  PaymentProviderInputError,
  type ConfirmPaymentInput,
  type PaymentProvider,
  type ProviderConfirmResult,
  type ProviderLookupResult,
} from "@/server/payments/providers/types";

const T0 = "2026-11-27T12:00:00.000Z";

interface Harness {
  provider: PaymentProvider;
  /** The buyer authenticated a CARD payment for `ref`/`amount` under `key`. */
  authorize(key: string, ref: string, amount: bigint): Promise<void>;
  declineNext(code: string): void;
  failNextTransport(): void;
}

/** In-test fake of the Toss API, speaking Toss JSON. Behaviour follows the official contract, simplified. */
class FakeTossApi {
  private payments = new Map<string, { orderId: string; amount: number; status: "IN_PROGRESS" | "DONE" | "ABORTED" }>();
  private answers = new Map<string, TossHttpOutcome>();
  private nextDecline: string | null = null;
  private nextTransportError = false;
  private seq = 0;

  authorize(key: string, orderId: string, amount: number) {
    this.payments.set(key, { orderId, amount, status: "IN_PROGRESS" });
  }
  declineNext(code: string) {
    this.nextDecline = code;
  }
  failNextTransport() {
    this.nextTransportError = true;
  }

  private body(key: string) {
    const p = this.payments.get(key)!;
    return {
      paymentKey: key,
      orderId: p.orderId,
      mId: "tosspayments",
      status: p.status,
      currency: "KRW",
      method: "카드",
      totalAmount: p.amount,
      approvedAt: p.status === "DONE" ? "2026-11-27T21:00:00+09:00" : null,
      lastTransactionKey: p.status === "DONE" ? `txrd_fake_${this.seq}` : null,
      card: { issuerCode: "41" },
      easyPay: null,
    };
  }

  send(req: { method: string; path: string; headers: Record<string, string>; body: string | null }): TossHttpOutcome {
    if (this.nextTransportError) {
      this.nextTransportError = false;
      return { kind: "transport_error" };
    }
    if (req.method === "GET") {
      const key = decodeURIComponent(req.path.slice("/v1/payments/".length));
      if (!this.payments.has(key)) return { kind: "response", status: 404, body: JSON.stringify({ code: "NOT_FOUND_PAYMENT", message: "존재하지 않는 결제 정보 입니다." }) };
      return { kind: "response", status: 200, body: JSON.stringify(this.body(key)) };
    }
    const idem = req.headers["Idempotency-Key"];
    const prior = this.answers.get(idem);
    if (prior) return prior;
    const { paymentKey, orderId, amount } = JSON.parse(req.body!) as { paymentKey: string; orderId: string; amount: number };
    const p = this.payments.get(paymentKey);
    let out: TossHttpOutcome;
    if (!p) out = { kind: "response", status: 404, body: JSON.stringify({ code: "NOT_FOUND_PAYMENT" }) };
    else if (p.status !== "IN_PROGRESS") out = { kind: "response", status: 400, body: JSON.stringify({ code: "ALREADY_PROCESSED_PAYMENT" }) };
    else if (p.orderId !== orderId || p.amount !== amount) out = { kind: "response", status: 400, body: JSON.stringify({ code: "INVALID_REQUEST" }) };
    else if (this.nextDecline) {
      p.status = "ABORTED";
      out = { kind: "response", status: 403, body: JSON.stringify({ code: this.nextDecline, message: "결제 승인이 거절되었습니다." }) };
      this.nextDecline = null;
    } else {
      p.status = "DONE";
      this.seq++;
      out = { kind: "response", status: 200, body: JSON.stringify(this.body(paymentKey)) };
    }
    this.answers.set(idem, out);
    return out;
  }
}

/** Test-only PaymentProvider = pure Toss mapping + the fake API. */
class TossMappingHarnessProvider implements PaymentProvider {
  readonly name = "TOSS" as const;
  constructor(readonly api: FakeTossApi) {}
  async confirm(input: ConfirmPaymentInput): Promise<ProviderConfirmResult> {
    const req = buildTossConfirmRequest(input);
    return interpretTossConfirmResponse(input, this.api.send(req));
  }
  async getPaymentByKey(input: { providerPaymentId: string }): Promise<ProviderLookupResult> {
    return interpretTossLookupResponse(input.providerPaymentId, this.api.send(buildTossLookupRequest(input.providerPaymentId)));
  }
}

const harnesses: Record<string, () => Harness> = {
  mock: () => {
    const p = new MockPaymentProvider("test", new FixedClock(T0));
    return {
      provider: p,
      authorize: (key, ref, amount) =>
        p.control.authorize({ providerPaymentId: key, merchantPaymentRef: ref, amount, method: { methodType: "CARD", methodRaw: "카드", cardCompany: "SHINHAN" } }),
      declineNext: (code) => p.control.queueConfirm({ kind: "decline", code }),
      failNextTransport: () => p.control.queueConfirm({ kind: "transport_error" }),
    };
  },
  "toss-mapping": () => {
    const api = new FakeTossApi();
    return {
      provider: new TossMappingHarnessProvider(api),
      authorize: async (key, ref, amount) => api.authorize(key, ref, Number(amount)),
      declineNext: (code) => api.declineNext(code),
      failNextTransport: () => api.failNextTransport(),
    };
  },
};

const KEY = "pk_contract_0001";
const INPUT: ConfirmPaymentInput = {
  providerPaymentId: KEY,
  merchantPaymentRef: "nzp_contract_ref_0001",
  amount: BigInt(77000),
  idempotencyKey: "nazir-confirm-contract-0000000001",
};

describe.each(Object.keys(harnesses))("PaymentProvider contract — %s", (name) => {
  let h: Harness;
  beforeEach(async () => {
    h = harnesses[name]();
    await h.authorize(KEY, INPUT.merchantPaymentRef, INPUT.amount);
  });

  it("approves and echoes the payment key and merchant reference it was given", async () => {
    const r = await h.provider.confirm(INPUT);
    expect(r.kind).toBe("APPROVED");
    if (r.kind !== "APPROVED") return;
    expect(r.payment).toMatchObject({ providerPaymentId: KEY, merchantPaymentRef: INPUT.merchantPaymentRef, approvedAmount: BigInt(77000), methodType: "CARD", cardCompany: "SHINHAN" });
    expect(r.payment.approvedAt).toBeInstanceOf(Date);
    expect(r.payment.merchantId).toEqual(expect.any(String));
    expect(r.payment.pgTransactionId).toEqual(expect.any(String));
    expect(r.payment.unmapped).toEqual([]);
  });

  it("the same idempotency key returns the same answer (no second approval)", async () => {
    const a = await h.provider.confirm(INPUT);
    const b = await h.provider.confirm(INPUT);
    expect(b).toEqual(a);
  });

  it("a second key for an approved payment is INDETERMINATE, never a new approval or a decline", async () => {
    await h.provider.confirm(INPUT);
    const r = await h.provider.confirm({ ...INPUT, idempotencyKey: "nazir-confirm-contract-0000000002" });
    expect(r).toEqual({ kind: "INDETERMINATE", reason: "already_processed" });
  });

  it("an explicit refusal is DECLINED, and the lookup then reports ABORTED", async () => {
    h.declineNext("REJECT_CARD_PAYMENT");
    expect(await h.provider.confirm(INPUT)).toMatchObject({ kind: "DECLINED", code: "REJECT_CARD_PAYMENT" });
    expect(await h.provider.getPaymentByKey({ providerPaymentId: KEY })).toMatchObject({ kind: "REPORTED", state: "ABORTED" });
  });

  it("a transport failure is INDETERMINATE and leaves the payment approvable", async () => {
    h.failNextTransport();
    expect(await h.provider.confirm(INPUT)).toEqual({ kind: "INDETERMINATE", reason: "transport_error" });
    expect((await h.provider.confirm(INPUT)).kind).toBe("APPROVED");
  });

  it("lookup: AUTH_ONLY before approval, APPROVED after (same facts as confirm), NOT_FOUND for an unknown key", async () => {
    expect(await h.provider.getPaymentByKey({ providerPaymentId: KEY })).toMatchObject({ kind: "REPORTED", state: "AUTH_ONLY" });
    const c = await h.provider.confirm(INPUT);
    const l = await h.provider.getPaymentByKey({ providerPaymentId: KEY });
    expect(l.kind).toBe("APPROVED");
    if (c.kind === "APPROVED" && l.kind === "APPROVED") {
      expect(l.payment.approvedAmount).toBe(c.payment.approvedAmount);
      expect(l.payment.merchantPaymentRef).toBe(c.payment.merchantPaymentRef);
    }
    expect(await h.provider.getPaymentByKey({ providerPaymentId: "pk_unknown_9999" })).toEqual({ kind: "NOT_FOUND" });
  });

  it("the same idempotency key sent for ANOTHER payment never returns the first payment's approval", async () => {
    await h.authorize("pk_contract_0002", "nzp_contract_ref_0002", INPUT.amount);
    await h.provider.confirm(INPUT);
    const r = await h.provider.confirm({ ...INPUT, providerPaymentId: "pk_contract_0002", merchantPaymentRef: "nzp_contract_ref_0002" });
    expect(r).toEqual({ kind: "INDETERMINATE", reason: "response_mismatch" });
    expect(await h.provider.getPaymentByKey({ providerPaymentId: "pk_contract_0002" })).toMatchObject({ kind: "REPORTED", state: "AUTH_ONLY" });
  });

  it("an amount or merchant reference that does not match the authentication is never approved", async () => {
    const r = await h.provider.confirm({ ...INPUT, amount: BigInt(1) });
    expect(r.kind).toBe("INDETERMINATE");
  });

  it("malformed input throws a programming error instead of returning a PG outcome", async () => {
    await expect(h.provider.confirm({ ...INPUT, merchantPaymentRef: "x" })).rejects.toThrow(PaymentProviderInputError);
    await expect(h.provider.getPaymentByKey({ providerPaymentId: "" })).rejects.toThrow(PaymentProviderInputError);
  });
});
