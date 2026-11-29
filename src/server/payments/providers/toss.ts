/**
 * Toss PaymentProvider — the HTTP adapter around the pure mapping (Step 6 1차-A, D-010 결제창형, PROVIDERS §1).
 *
 * It only moves bytes: request building and every interpretation stay in toss-mapping.ts, so the Provider contract
 * tests cover the same rules with and without a network. What this file adds:
 *   - `Authorization: Basic base64(secretKey + ":")` (the 결제창형 secret key `gsk`, server-only, never logged)
 *   - a timeout per call (confirm 60 s — A-031; lookup 10 s) via AbortController; the response body is read inside the
 *     same timeout. A timeout or a transport failure becomes TossHttpOutcome `timeout` / `transport_error`, which the
 *     mapping turns into INDETERMINATE — never a failure (D-003).
 *   - `redirect: "error"`, `cache: "no-store"`: an API call is never followed elsewhere and never cached.
 * The `fetch` implementation is injected (tests, no real Toss key needed). Nothing here logs or rethrows a response
 * body, a header or the key. The one fixed Idempotency-Key per payment attempt is chosen by the caller
 * (ConfirmPaymentInput.idempotencyKey) and sent unchanged on every retry.
 */
import {
  buildTossConfirmRequest,
  buildTossLookupRequest,
  interpretTossConfirmResponse,
  interpretTossLookupResponse,
  type TossHttpOutcome,
  type TossRequest,
} from "./toss-mapping";
import type { ConfirmPaymentInput, PaymentProvider, ProviderConfirmResult, ProviderLookupResult } from "./types";

export const TOSS_API_BASE = "https://api.tosspayments.com";
export const TOSS_CONFIRM_TIMEOUT_MS = 60_000;
export const TOSS_LOOKUP_TIMEOUT_MS = 10_000;

const SECRET_KEY = /^(test|live)_gsk_[A-Za-z0-9]+$/;

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string | null; signal: AbortSignal; redirect: "error"; cache: "no-store" }) => Promise<{
  status: number;
  text(): Promise<string>;
}>;

export interface TossProviderOptions {
  /** TOSS_SECRET_KEY (결제창형 `gsk`). */
  secretKey: string;
  fetch?: FetchLike;
  baseUrl?: string;
  confirmTimeoutMs?: number;
  lookupTimeoutMs?: number;
}

export class TossProviderConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TossProviderConfigError";
  }
}

export class TossPaymentProvider implements PaymentProvider {
  readonly name = "TOSS" as const;
  readonly #authorization: string;
  readonly #fetch: FetchLike;
  readonly #base: string;
  readonly #confirmTimeoutMs: number;
  readonly #lookupTimeoutMs: number;

  constructor(opts: TossProviderOptions) {
    if (typeof opts?.secretKey !== "string" || !SECRET_KEY.test(opts.secretKey)) throw new TossProviderConfigError("Toss secret key must be a 결제창형 key (test_gsk_… / live_gsk_…)");
    this.#authorization = `Basic ${Buffer.from(`${opts.secretKey}:`, "utf8").toString("base64")}`;
    this.#fetch = opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
    this.#base = opts.baseUrl ?? TOSS_API_BASE;
    this.#confirmTimeoutMs = opts.confirmTimeoutMs ?? TOSS_CONFIRM_TIMEOUT_MS;
    this.#lookupTimeoutMs = opts.lookupTimeoutMs ?? TOSS_LOOKUP_TIMEOUT_MS;
  }

  async confirm(input: ConfirmPaymentInput): Promise<ProviderConfirmResult> {
    const req = buildTossConfirmRequest(input); // throws on malformed input before any network call
    return interpretTossConfirmResponse(input, await this.#send(req, this.#confirmTimeoutMs));
  }

  async getPaymentByKey(input: { providerPaymentId: string }): Promise<ProviderLookupResult> {
    const req = buildTossLookupRequest(input.providerPaymentId);
    return interpretTossLookupResponse(input.providerPaymentId, await this.#send(req, this.#lookupTimeoutMs));
  }

  async #send(req: TossRequest, timeoutMs: number): Promise<TossHttpOutcome> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await this.#fetch(this.#base + req.path, {
        method: req.method,
        headers: { ...req.headers, Authorization: this.#authorization },
        body: req.body,
        signal: controller.signal,
        redirect: "error",
        cache: "no-store",
      });
      const body = await res.text();
      return { kind: "response", status: res.status, body };
    } catch {
      return controller.signal.aborted ? { kind: "timeout" } : { kind: "transport_error" };
    } finally {
      clearTimeout(timer);
    }
  }
}
