/**
 * Toss PaymentProvider — the HTTP transport around the pure mapping in toss-mapping.ts (Step 6 unit 5, D-010).
 * Server-only. The only Toss endpoints used are the two the 결제창형 secret key may call:
 *   POST /v1/payments/confirm            (Idempotency-Key = one fixed key per payment attempt)
 *   GET  /v1/payments/{paymentKey}       (lookup by payment key — used by recovery, Unit 6)
 * NOT the merchant-reference lookup (`/v1/payments/orders/{orderId}`): a gsk key cannot call it (PROVIDERS §1.3).
 *
 * Transport rules:
 *   - Basic auth `base64(secretKey + ":")`, built per request; the key never leaves this module, is never logged and
 *     never appears in an error message. Only `test_gsk_…` / `live_gsk_…` keys are accepted (the startup check also
 *     refuses API-individual `sk` keys).
 *   - Fixed base URL (https://api.tosspayments.com); `redirect: "error"` so a redirect can never carry the key elsewhere.
 *   - One attempt per call with an AbortSignal timeout (confirm: A-031 setting, default 60 s). A timeout or transport
 *     failure is INDETERMINATE (the PG may have approved): the caller keeps the payment protected and retries with the
 *     SAME idempotency key or looks it up by payment key. No retry loop here.
 *   - The response body is handed to the pure interpreters and dropped: nothing here logs PG bodies or messages.
 */
import { buildTossConfirmRequest, buildTossLookupRequest, interpretTossConfirmResponse, interpretTossLookupResponse, type TossHttpOutcome, type TossRequest } from "./toss-mapping";
import type { ConfirmPaymentInput, PaymentProvider, ProviderConfirmResult, ProviderLookupResult } from "./types";

import type { CancelFact, CancelObservation } from "../../admin/refund-verification";

export const TOSS_API_BASE = "https://api.tosspayments.com";
/** A-031 initial value of the confirm timeout setting (ARCHITECTURE §5.2a). */
export const DEFAULT_TOSS_CONFIRM_TIMEOUT_MS = 60_000;
export const DEFAULT_TOSS_LOOKUP_TIMEOUT_MS = 10_000;
/** Bodies above this are not a Toss Payment object; reading stops and the answer is treated as unreadable. */
const MAX_BODY_BYTES = 256 * 1024;
const GSK = /^(test|live)_gsk_[A-Za-z0-9_]+$/;

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface TossProviderOptions {
  secretKey: string;
  confirmTimeoutMs?: number;
  lookupTimeoutMs?: number;
  /** Test seam only (defaults to the global fetch). */
  fetch?: FetchLike;
}

export class TossProviderConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TossProviderConfigError";
  }
}

async function readBounded(res: Response): Promise<string | null> {
  const len = Number(res.headers.get("content-length") ?? "0");
  if (len > MAX_BODY_BYTES) return null;
  const text = await res.text();
  return Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES ? null : text;
}

export class TossPaymentProvider implements PaymentProvider {
  readonly name = "TOSS" as const;
  readonly #auth: string;
  readonly #confirmTimeoutMs: number;
  readonly #lookupTimeoutMs: number;
  readonly #fetch: FetchLike;

  constructor(o: TossProviderOptions) {
    if (typeof o.secretKey !== "string" || !GSK.test(o.secretKey)) throw new TossProviderConfigError("Toss secret key must be a 결제창형 gsk key");
    const ms = (v: number | undefined, d: number) => {
      const n = v ?? d;
      if (!Number.isInteger(n) || n < 1000 || n > 120_000) throw new TossProviderConfigError("Toss timeout must be 1000..120000 ms");
      return n;
    };
    this.#auth = `Basic ${Buffer.from(`${o.secretKey}:`, "utf8").toString("base64")}`;
    this.#confirmTimeoutMs = ms(o.confirmTimeoutMs, DEFAULT_TOSS_CONFIRM_TIMEOUT_MS);
    this.#lookupTimeoutMs = ms(o.lookupTimeoutMs, DEFAULT_TOSS_LOOKUP_TIMEOUT_MS);
    this.#fetch = o.fetch ?? ((url, init) => fetch(url, init));
  }

  async #send(req: TossRequest, timeoutMs: number): Promise<TossHttpOutcome> {
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      const res = await this.#fetch(TOSS_API_BASE + req.path, {
        method: req.method,
        headers: { ...req.headers, Authorization: this.#auth, Accept: "application/json" },
        body: req.body ?? undefined,
        redirect: "error",
        cache: "no-store",
        signal,
      });
      const body = await readBounded(res);
      // An oversized body is handed on as an empty one: the interpreters classify it as unreadable / indeterminate.
      return { kind: "response", status: res.status, body: body ?? "" };
    } catch (e) {
      if (signal.aborted || (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError"))) return { kind: "timeout" };
      return { kind: "transport_error" };
    }
  }

  async confirm(input: ConfirmPaymentInput): Promise<ProviderConfirmResult> {
    const req = buildTossConfirmRequest(input); // throws on malformed input (caller bug, never a PG outcome)
    return interpretTossConfirmResponse(input, await this.#send(req, this.#confirmTimeoutMs));
  }

  async lookupCancellation(
    input: { paymentKey: string; merchantRef: string },
    expectedMerchantIds: readonly string[],
  ): Promise<CancelObservation> {
    const unavailable = { kind: "UNAVAILABLE" } as const;
    if (expectedMerchantIds.length === 0) return unavailable;
    const result = await this.#send(buildTossLookupRequest(input.paymentKey), this.#lookupTimeoutMs);
    if (result.kind !== "response" || result.status !== 200) return unavailable;
    let payment;
    try {
      payment = JSON.parse(result.body);
    } catch {
      return unavailable;
    }
    if (!payment || payment.paymentKey !== input.paymentKey || payment.orderId !== input.merchantRef ||
        !expectedMerchantIds.includes(payment.mId) || payment.currency !== "KRW" ||
        !["CANCELED", "PARTIAL_CANCELED"].includes(payment.status) || !Array.isArray(payment.cancels)) return unavailable;

    const cancels: CancelFact[] = [];
    for (const cancel of payment.cancels) {
      if (!cancel || typeof cancel.transactionKey !== "string" ||
          !Number.isSafeInteger(cancel.cancelAmount) || cancel.cancelAmount <= 0) return unavailable;
      cancels.push({
        id: cancel.transactionKey,
        amount: BigInt(cancel.cancelAmount),
        state: cancel.cancelStatus === "DONE" ? "SUCCEEDED" : "UNKNOWN",
      });
    }
    return { kind: "OBSERVED", provider: this.name, ...input, currency: payment.currency, merchantVerified: true, cancels };
  }

  async getPaymentByKey(input: { providerPaymentId: string }): Promise<ProviderLookupResult> {
    const req = buildTossLookupRequest(input.providerPaymentId);
    return interpretTossLookupResponse(input.providerPaymentId, await this.#send(req, this.#lookupTimeoutMs));
  }
}
