/**
 * PaymentProvider contract (Step 6 unit 1, ARCHITECTURE.md §6.2, DECISIONS D-010 as changed 2026-11-27).
 *
 * The same contract for the Mock provider and the (later) Toss adapter. The payment domain sees ONLY these types: no
 * Toss field name, status string, error code or SDK object crosses this boundary. Adapters normalise everything.
 *
 * Scope of the server-side provider (Toss 결제창형 결제, SDK V2 `widgets()`):
 *   - confirm a payment the browser authenticated (Toss `POST /v1/payments/confirm`)
 *   - look a payment up by the provider's payment key (Toss `GET /v1/payments/{paymentKey}`)
 * There is no `createCheckout`: with 결제창형 the browser SDK opens the payment window itself and the server only
 * decides the amount / orderId / orderName / return URLs (payment-start API, a later unit). There is no lookup by
 * merchant reference: the 결제창형 secret key (`gsk`) cannot call `GET /v1/payments/orders/{orderId}` (PROVIDERS §1.3).
 * Webhook verification/parsing is NOT part of this contract yet: the signing-key question for 결제창형 MIDs is
 * unresolved (PROVIDERS §1.7, DECISIONS E-012) and no unsigned-webhook path may be built around it.
 *
 * Result semantics — the domain must treat them exactly like this:
 *   APPROVED       the provider reports the payment as approved. Facts only: the adapter does NOT compare the amount
 *                  with the order or check the allow-list — the domain does (A-030, A-032, EXCESS/REVIEW path).
 *   DECLINED       the provider explicitly refused the approval (card declined, limit, …). Money did not move.
 *   INDETERMINATE  anything else: timeout, transport error, 5xx, 429, "already processing", "already processed",
 *                  unclassified or unreadable answers, misconfiguration. NEVER evidence of failure (D-003, A-031):
 *                  the domain keeps the payment CONFIRMING/UNKNOWN and resolves it later (same idempotency key retry,
 *                  lookup by payment key).
 * Lookup results add:
 *   REPORTED       the provider returned a payment that is not approved-and-intact (READY, AUTH_ONLY, ABORTED,
 *                  EXPIRED, CANCELED, …). This is a reported fact; whether a state is final for NAZIR is decided by the
 *                  recovery policy (Q-003/Q-005, sandbox SBX-06/07), not here.
 *   NOT_FOUND      the provider says it has no such payment. For a not-yet-approved payment this is NOT failure
 *                  evidence either (the lookup API documents approved payments only).
 *   UNREADABLE     the provider answered "OK" but the body could not be interpreted.
 */

/** Value of `payments.provider` for rows a provider creates (A-025: the execution stage is not stored). */
export type PaymentProviderName = "MOCK" | "TOSS";

/** NAZIR's normalised method of an APPROVED payment. DISALLOWED = a method NAZIR does not sell with (virtual account, …). */
export type NormalizedMethodType = "CARD" | "EASY_PAY" | "DISALLOWED";

/** A field the adapter could not map with certainty. The domain must not auto-confirm a sale with unmapped facts. */
export interface UnmappedField {
  /** Provider-neutral field name, e.g. "method", "cardCompany", "easyPayProvider", "approvedAt", "merchantId". */
  field: string;
  /** Why it is unmapped. Never the raw value: raw values may carry data we must not log. */
  reason: "missing" | "unknown_value" | "invalid_format";
}

export interface NormalizedApprovedPayment {
  /** Provider payment key (Toss `paymentKey`) → payments.provider_payment_id. Kept verbatim. */
  providerPaymentId: string;
  /** Our merchant reference echoed by the provider (Toss `orderId`) → must equal payments.merchant_payment_ref. */
  merchantPaymentRef: string;
  /**
   * Merchant (store) id the provider says the payment belongs to (Toss `mId`), verbatim. null when missing or not a
   * plausible id — then `unmapped` says so and the approval is not complete evidence. The adapter does NOT compare it
   * with an expected MID: that check belongs to the domain (no expected-MID setting exists yet — see PROVIDERS §1.11).
   */
  merchantId: string | null;
  /** Approved amount in KRW (Toss `totalAmount`) → payments.approved_amount. Not compared here. */
  approvedAmount: bigint;
  currency: string;
  /** Approval time reported by the provider → payments.approved_at candidate. null when missing/unparseable (see unmapped). */
  approvedAt: Date | null;
  /** Provider transaction id of the approval (Toss `lastTransactionKey`, never the deprecated `transactionKey`). */
  pgTransactionId: string | null;
  /** Normalised method, see paymentApprovalMethodColumns (src/server/db/payment-method.ts) for the DB columns. */
  methodType: NormalizedMethodType;
  /** The provider's method label VERBATIM (Toss `method`, e.g. "카드"); null if the provider sent none. */
  methodRaw: string | null;
  /** Normalised card issuer (Toss English code, e.g. "SHINHAN") or null. Allow-list checks are the domain's job (D4). */
  cardCompany: string | null;
  /** Normalised easy-pay provider (NAZIR value, e.g. "TOSSPAY") or null. */
  easyPayProvider: string | null;
  /** Fields that could not be mapped. Non-empty ⇒ the domain must route the approval to review, not to PRIMARY. */
  unmapped: UnmappedField[];
}

export interface ConfirmPaymentInput {
  /** Provider payment key returned to the success URL, stored by Tx1 and committed BEFORE confirm is called. */
  providerPaymentId: string;
  /** payments.merchant_payment_ref (Toss `orderId`). */
  merchantPaymentRef: string;
  /** Amount decided by the server (orders.total_amount = payments.requested_amount). Never the returned query value. */
  amount: bigint;
  /** One fixed key per payment attempt, reused on every retry (Toss: ≤ 300 chars, valid 15 days). */
  idempotencyKey: string;
}

export type IndeterminateReason =
  | "transport_error"
  | "timeout"
  | "server_error"
  | "rate_limited"
  | "processing"
  | "already_processed"
  | "not_found"
  | "auth_or_config"
  | "unexpected_status"
  | "response_mismatch"
  | "unreadable"
  | "unclassified"
  /** The PG says the payment's authentication has expired (Toss EXPIRED_PAYMENT, Sandbox SBX-07). Not failure evidence
   * on its own: only together with a matching ABORTED / EXPIRED lookup (expiry-evidence.ts, user decision 2026-12-01). */
  | "expired";

export type ProviderConfirmResult =
  | { kind: "APPROVED"; payment: NormalizedApprovedPayment }
  /** `code` is the provider's error code (Toss `code`), for logs/review only. `message` is omitted unless known safe. */
  | { kind: "DECLINED"; code: string; message?: string }
  | { kind: "INDETERMINATE"; reason: IndeterminateReason };

/** Provider payment states other than "approved and intact", in neutral terms (Toss: READY / IN_PROGRESS / …). */
export type ReportedPaymentState = "READY" | "AUTH_ONLY" | "ABORTED" | "EXPIRED" | "CANCELED" | "PARTIAL_CANCELED" | "WAITING_FOR_DEPOSIT";

export type ProviderLookupResult =
  | { kind: "APPROVED"; payment: NormalizedApprovedPayment }
  | {
      kind: "REPORTED";
      state: ReportedPaymentState;
      providerPaymentId: string;
      merchantPaymentRef: string | null;
      /** Facts the PG reports for a not-approved payment too (Sandbox 2026-12-01: IN_PROGRESS / ABORTED carry them).
       * Absent / invalid → null, and any check that needs them fails closed. */
      amount?: bigint | null;
      currency?: string | null;
      merchantId?: string | null;
    }
  | { kind: "NOT_FOUND" }
  | { kind: "UNREADABLE"; reason: string }
  | { kind: "INDETERMINATE"; reason: IndeterminateReason };

export interface PaymentProvider {
  readonly name: PaymentProviderName;
  confirm(input: ConfirmPaymentInput): Promise<ProviderConfirmResult>;
  getPaymentByKey(input: { providerPaymentId: string }): Promise<ProviderLookupResult>;
}

/** Toss `orderId` / payments.merchant_payment_ref charset and length (PROVIDERS §1.2). */
export const MERCHANT_PAYMENT_REF = /^[A-Za-z0-9_=-]{6,64}$/;
/** Toss idempotency key limit (PROVIDERS §1.6). */
export const MAX_IDEMPOTENCY_KEY_LENGTH = 300;
/** Toss paymentKey limit (PROVIDERS §1.2): kept verbatim, only length / control characters are checked. */
export const MAX_PROVIDER_PAYMENT_ID_LENGTH = 200;

export class PaymentProviderInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PaymentProviderInputError";
  }
}

/**
 * Programming-error guard shared by every adapter: a malformed input is a bug in the caller, never a PG outcome, so
 * it throws instead of returning DECLINED/INDETERMINATE. Messages never contain the values.
 */
export function assertConfirmInput(input: ConfirmPaymentInput): void {
  assertProviderPaymentId(input.providerPaymentId);
  if (!MERCHANT_PAYMENT_REF.test(input.merchantPaymentRef)) throw new PaymentProviderInputError("merchantPaymentRef has an invalid format");
  if (typeof input.amount !== "bigint" || input.amount <= BigInt(0)) throw new PaymentProviderInputError("amount must be a positive bigint");
  const k = input.idempotencyKey;
  if (typeof k !== "string" || k.length < 16 || k.length > MAX_IDEMPOTENCY_KEY_LENGTH || /[^\x21-\x7e]/.test(k))
    throw new PaymentProviderInputError("idempotencyKey must be 16..300 printable ASCII characters");
}

export function assertProviderPaymentId(id: string): void {
  if (typeof id !== "string" || id.length === 0 || id.length > MAX_PROVIDER_PAYMENT_ID_LENGTH || /[^\x21-\x7e]/.test(id))
    throw new PaymentProviderInputError("providerPaymentId must be 1..200 printable ASCII characters");
}
