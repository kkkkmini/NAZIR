/**
 * Mock PaymentProvider — local/test ONLY (A-024, A-026, D-013). Server-side module; never imported by client code.
 *
 * - The constructor itself refuses every runtime other than local/test, independent of the startup guard
 *   (runtime-config.ts already refuses PAYMENT_PROVIDER=mock outside local/test): a wrong variable can never yield a
 *   working Mock in staging/production. Rows created with it carry payments.provider = 'MOCK' (PRV-06 finds them).
 * - It simulates a PG ledger in memory: a payment is "authenticated" by the test (`control.authorize`, the stand-in
 *   for the buyer finishing the Toss payment window), then confirmed / looked up through the PaymentProvider contract.
 * - Faults are injected ONLY through `control` (test code). There is no route, header or query parameter that steers
 *   the Mock; nothing reachable by a user changes its behaviour.
 * - Deterministic: no randomness, no sleeps, time from the injected Clock, ids from counters, faults consumed in call
 *   order. A "delayed response" is a promise the test resolves, never a timer.
 * - It stores no secrets and no personal data: references, amounts and method labels only.
 * - Every result is a fresh copy: mutating a returned object never changes the ledger or a stored idempotent answer.
 *
 * What the Mock models (and what it does not): it reproduces the *contract* NAZIR relies on — idempotent confirm
 * (same key ⇒ first answer), lost responses, transient failures, 10-minute authentication validity, lookup by payment
 * key — in NAZIR's normalised terms. It does NOT claim that Toss behaves the same way in every detail; Toss-specific
 * behaviour is verified against the official contract (toss-mapping.ts) and the sandbox (TEST_PLAN SBX-*).
 */
import type { Clock } from "../../lib/clock";
import {
  assertConfirmInput,
  assertProviderPaymentId,
  type ConfirmPaymentInput,
  type IndeterminateReason,
  type NormalizedApprovedPayment,
  type NormalizedMethodType,
  type PaymentProvider,
  type ProviderConfirmResult,
  type ProviderLookupResult,
} from "./types";

export class MockPaymentProviderNotAllowedError extends Error {
  constructor(runtimeEnv: string) {
    super(`Mock payment provider is not allowed in ${runtimeEnv} (A-024, D-013)`);
    this.name = "MockPaymentProviderNotAllowedError";
  }
}

/** Merchant id the Mock reports on every approval (a fixed fake value; never a real Toss MID). */
export const MOCK_MERCHANT_ID = "mock_mid";

/** Mock-only authentication validity, modelled on Toss: confirm within 10 minutes of authentication (PROVIDERS §1.2). */
export const MOCK_AUTH_VALIDITY_MS = 10 * 60_000;

export interface MockAuthorization {
  providerPaymentId: string;
  merchantPaymentRef: string;
  /** Amount the browser authenticated (what the server put into the checkout). */
  amount: bigint;
  /** Method the "buyer" used. A DISALLOWED method needs a raw label, like a real PG report would carry. */
  method: { methodType: NormalizedMethodType; methodRaw: string | null; cardCompany?: string | null; easyPayProvider?: string | null };
  /** Simulates a PG that approves a different amount than requested (amount-mismatch / EXCESS path tests). */
  approvedAmountOverride?: bigint;
}

/** Injected confirm behaviours, consumed one per confirm() call in call order. */
export type MockConfirmFault =
  /** The PG refuses the approval (card declined, limit, …). */
  | { kind: "decline"; code: string }
  /** Nothing reaches the PG (DNS, connection refused/reset before the request is sent). */
  | { kind: "transport_error" }
  /** The PG approves, but the response is lost (timeout / reset after processing). */
  | { kind: "lost_response" }
  /** The call times out and the PG did NOT process it. */
  | { kind: "timeout_unprocessed" }
  /** 5xx: not processed. */
  | { kind: "server_error" }
  /** "Same key still processing" (Toss 409 IDEMPOTENT_REQUEST_PROCESSING): not processed by this call. */
  | { kind: "processing" }
  /** 429: not processed. */
  | { kind: "rate_limited" }
  /** Processed normally, but the response is delivered only when `release` resolves (out-of-order responses). */
  | { kind: "delayed"; release: Promise<void> };

/** Injected lookup behaviours, consumed one per getPaymentByKey() call in call order. */
export type MockLookupFault =
  | { kind: "timeout" }
  | { kind: "transport_error" }
  | { kind: "server_error" }
  | { kind: "rate_limited" }
  | { kind: "unreadable" }
  | { kind: "not_found" };

type PgState = "AUTH_ONLY" | "DONE" | "ABORTED" | "EXPIRED";

interface PgPayment {
  auth: MockAuthorization;
  authenticatedAt: Date;
  state: PgState;
  approved: NormalizedApprovedPayment | null;
}

/** The first answer the simulated PG produced for an idempotency key, with the request it answered. */
interface IdempotentAnswer {
  request: { providerPaymentId: string; merchantPaymentRef: string; amount: bigint };
  result: ProviderConfirmResult;
}

/** Deep copy, so a caller mutating a result can never change the Mock's ledger or stored idempotent answers. */
function clonePayment(p: NormalizedApprovedPayment): NormalizedApprovedPayment {
  return { ...p, approvedAt: p.approvedAt === null ? null : new Date(p.approvedAt), unmapped: p.unmapped.map((u) => ({ ...u })) };
}

function cloneConfirmResult(r: ProviderConfirmResult): ProviderConfirmResult {
  return r.kind === "APPROVED" ? { kind: "APPROVED", payment: clonePayment(r.payment) } : { ...r };
}

export class MockPaymentControl {
  /** @internal */ readonly ledger = new Map<string, PgPayment>();
  /** @internal */ readonly answers = new Map<string, IdempotentAnswer>();
  /** @internal */ readonly confirmFaults: MockConfirmFault[] = [];
  /** @internal */ readonly lookupFaults: MockLookupFault[] = [];
  private readonly scopedConfirmFaults = new Map<string,MockConfirmFault[]>();
  private readonly scopedLookupFaults = new Map<string,MockLookupFault[]>();
  /** @internal */ txSeq = 0;
  /** Calls that reached the provider object (for assertions). */
  confirmCalls = 0;
  lookupCalls = 0;

  constructor(private readonly clock: Clock) {}

  /** The buyer finished the payment window: the PG now holds an authenticated, not yet approved payment. */
  async authorize(a: MockAuthorization): Promise<void> {
    assertProviderPaymentId(a.providerPaymentId);
    if (a.method.methodType === "DISALLOWED" && !a.method.methodRaw) throw new Error("mock: a DISALLOWED method needs methodRaw");
    const authenticatedAt = await this.clock.now();
    if (this.ledger.has(a.providerPaymentId)) throw new Error("mock: payment key already authorized");
    this.ledger.set(a.providerPaymentId, { auth: {...a,method:{...a.method}}, authenticatedAt:new Date(authenticatedAt), state: "AUTH_ONLY", approved: null });
  }

  queueConfirm(...faults: MockConfirmFault[]): void {
    this.confirmFaults.push(...faults);
  }

  queueLookup(...faults: MockLookupFault[]): void {
    this.lookupFaults.push(...faults);
  }

  /** Test-only fault injection scoped to a specific authorized payment. The caller cannot steer another checkout. */
  queueConfirmFor(paymentKey:string,...faults:MockConfirmFault[]):void {
    if(!this.ledger.has(paymentKey))throw new Error("mock: payment not authorized");
    this.scopedConfirmFaults.set(paymentKey,[...(this.scopedConfirmFaults.get(paymentKey)??[]),...faults]);
  }
  queueLookupFor(paymentKey:string,...faults:MockLookupFault[]):void {
    if(!this.ledger.has(paymentKey))throw new Error("mock: payment not authorized");
    this.scopedLookupFaults.set(paymentKey,[...(this.scopedLookupFaults.get(paymentKey)??[]),...faults]);
  }
  private nextFault<T>(key:string,scoped:Map<string,T[]>,legacy:T[]):T|undefined {
    const queue=scoped.get(key);
    if(!queue?.length)return legacy.shift();
    const fault=queue.shift();if(!queue.length)scoped.delete(key);return fault;
  }
  nextConfirmFault(key:string){return this.nextFault(key,this.scopedConfirmFaults,this.confirmFaults);}
  nextLookupFault(key:string){return this.nextFault(key,this.scopedLookupFaults,this.lookupFaults);}

  /** The simulated PG state of a payment (tests assert "the PG did / did not approve"). */
  pgState(providerPaymentId: string): PgState | "UNKNOWN_KEY" {
    return this.ledger.get(providerPaymentId)?.state ?? "UNKNOWN_KEY";
  }

  pendingFaults(): number {
    return this.confirmFaults.length + this.lookupFaults.length + [...this.scopedConfirmFaults.values(),...this.scopedLookupFaults.values()].reduce((n,q)=>n+q.length,0);
  }
}

const NOT_PROCESSED: Readonly<Partial<Record<MockConfirmFault["kind"], IndeterminateReason>>> = {
  transport_error: "transport_error",
  timeout_unprocessed: "timeout",
  server_error: "server_error",
  processing: "processing",
  rate_limited: "rate_limited",
};

function expireIfDue(p: PgPayment, now: Date): void {
  if (p.state === "AUTH_ONLY" && now.getTime() - p.authenticatedAt.getTime() >= MOCK_AUTH_VALIDITY_MS) p.state = "EXPIRED";
}

export class MockPaymentProvider implements PaymentProvider {
  readonly name = "MOCK" as const;
  readonly control: MockPaymentControl;

  constructor(
    runtimeEnv: string,
    private readonly clock: Clock,
  ) {
    if (runtimeEnv !== "local" && runtimeEnv !== "test") throw new MockPaymentProviderNotAllowedError(runtimeEnv);
    this.control = new MockPaymentControl(clock);
  }

  async confirm(input: ConfirmPaymentInput): Promise<ProviderConfirmResult> {
    assertConfirmInput(input);
    const c = this.control;
    c.confirmCalls++;
    const fault = c.nextConfirmFault(input.providerPaymentId); // scoped faults take priority; legacy test queue retained
    const now = await this.clock.now();

    const notProcessed = fault ? NOT_PROCESSED[fault.kind] : undefined;
    if (notProcessed) return { kind: "INDETERMINATE", reason: notProcessed };

    // ── simulated PG: everything from here to the end of the block runs synchronously (no await), so concurrent
    //    calls are processed one at a time, like a PG serialising one payment key. ──
    // Idempotency (Toss: the same key returns the first answer, 15 days). Only answers the PG produced are kept.
    // A stored answer is replayed ONLY for the same payment (paymentKey, merchant reference, amount). The same key
    // sent for another payment is a caller bug: it must never surface another payment's approval as this one's, and
    // it must not touch either payment → INDETERMINATE(response_mismatch), like the Toss mapping's echo check.
    const previous = c.answers.get(input.idempotencyKey);
    let result: ProviderConfirmResult;
    if (previous) {
      const q = previous.request;
      if (q.providerPaymentId !== input.providerPaymentId || q.merchantPaymentRef !== input.merchantPaymentRef || q.amount !== input.amount)
        return { kind: "INDETERMINATE", reason: "response_mismatch" };
      result = previous.result;
    } else {
      result = this.process(input, fault?.kind === "decline" ? fault.code : null, now);
      if (result.kind !== "INDETERMINATE")
        c.answers.set(input.idempotencyKey, {
          request: { providerPaymentId: input.providerPaymentId, merchantPaymentRef: input.merchantPaymentRef, amount: input.amount },
          result: cloneConfirmResult(result),
        });
    }
    // ── end of the simulated PG ──

    if (fault?.kind === "lost_response") return { kind: "INDETERMINATE", reason: "timeout" };
    if (fault?.kind === "delayed") await fault.release;
    return cloneConfirmResult(result);
  }

  async getPaymentByKey(input: { providerPaymentId: string }): Promise<ProviderLookupResult> {
    assertProviderPaymentId(input.providerPaymentId);
    const c = this.control;
    c.lookupCalls++;
    const fault = c.nextLookupFault(input.providerPaymentId);
    if (fault) {
      if (fault.kind === "unreadable") return { kind: "UNREADABLE", reason: "mock_unreadable" };
      if (fault.kind === "not_found") return { kind: "NOT_FOUND" };
      return { kind: "INDETERMINATE", reason: fault.kind === "timeout" ? "timeout" : fault.kind };
    }
    const now = await this.clock.now();
    const p = c.ledger.get(input.providerPaymentId);
    if (!p) return { kind: "NOT_FOUND" };
    expireIfDue(p, now);
    if (p.state === "DONE" && p.approved) return { kind: "APPROVED", payment: clonePayment(p.approved) };
    const state = p.state === "AUTH_ONLY" ? "AUTH_ONLY" : p.state === "ABORTED" ? "ABORTED" : "EXPIRED";
    return { kind: "REPORTED", state, providerPaymentId: input.providerPaymentId, merchantPaymentRef: p.auth.merchantPaymentRef };
  }

  /** One confirm request that reached the simulated PG and was processed. */
  private process(input: ConfirmPaymentInput, declineCode: string | null, now: Date): ProviderConfirmResult {
    const c = this.control;
    const p = c.ledger.get(input.providerPaymentId);
    if (!p) return { kind: "INDETERMINATE", reason: "not_found" };
    expireIfDue(p, now);
    if (p.state === "DONE") return { kind: "INDETERMINATE", reason: "already_processed" };
    if (p.state === "EXPIRED") return { kind: "INDETERMINATE", reason: "not_found" };
    if (p.state === "ABORTED") return { kind: "INDETERMINATE", reason: "already_processed" };
    if (p.auth.merchantPaymentRef !== input.merchantPaymentRef || p.auth.amount !== input.amount)
      return { kind: "INDETERMINATE", reason: "unclassified" };

    if (declineCode !== null) {
      p.state = "ABORTED";
      return { kind: "DECLINED", code: declineCode };
    }
    c.txSeq++;
    const m = p.auth.method;
    const approved: NormalizedApprovedPayment = {
      providerPaymentId: input.providerPaymentId,
      merchantPaymentRef: input.merchantPaymentRef,
      merchantId: MOCK_MERCHANT_ID,
      approvedAmount: p.auth.approvedAmountOverride ?? input.amount,
      currency: "KRW",
      approvedAt: new Date(now),
      pgTransactionId: `mock_tx_${String(c.txSeq).padStart(6, "0")}`,
      methodType: m.methodType,
      methodRaw: m.methodRaw,
      cardCompany: m.methodType === "DISALLOWED" ? null : (m.cardCompany ?? null),
      easyPayProvider: m.methodType === "DISALLOWED" ? null : (m.easyPayProvider ?? null),
      unmapped: [],
    };
    p.state = "DONE";
    p.approved = approved;
    return { kind: "APPROVED", payment: clonePayment(approved) };
  }
}
