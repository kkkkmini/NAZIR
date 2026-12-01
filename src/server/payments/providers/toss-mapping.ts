/**
 * Toss Payments — PURE request building and response normalisation (Step 6 unit 1). No network, no secrets, no I/O.
 *
 * The later Toss adapter will: build the request here → send it with Basic auth (secret key, server-only) and a
 * timeout → hand the outcome (HTTP status + raw body, or a transport failure) back to the `interpret*` functions.
 * Keeping these pure lets the Provider contract tests run the Toss mapping without a PG.
 *
 * Sources (official, opened 2026-11-27 — PROVIDERS §1): Core API Payment object (`status`, `method`, `totalAmount`,
 * `approvedAt`, `lastTransactionKey`, `card.issuerCode`, `easyPay.provider`), error-code catalogue (결제 승인 / 결제 조회),
 * organisation codes (card issuer two-digit codes, easy-pay codes), idempotency header (authorization page).
 *
 * Conservative by design:
 *   - DECLINED only for codes the catalogue documents as a refusal of THIS approval (card/account/limit rules) and only
 *     on a 4xx other than 429. Every other answer is INDETERMINATE (types.ts) — including ALREADY_PROCESSED_PAYMENT
 *     (it may mean "already approved"), NOT_FOUND_PAYMENT_SESSION, 5xx "payment not completed", key/config errors and
 *     codes we do not know. The list is a first classification for sandbox review (TEST_PLAN SBX), not a final policy.
 *   - A 200 answer is APPROVED only if it is a DONE payment for the SAME paymentKey and orderId we sent.
 *   - Values we cannot map are reported in `unmapped`, never guessed (this includes the merchant id `mId`; comparing
 *     it with the expected MID is the domain's job).
 * Nothing here logs. Returned reasons are fixed tokens, never raw bodies or messages.
 */
import { assertSafeRawMethod, PaymentMethodError } from "../../db/payment-method";
import {
  assertConfirmInput,
  assertProviderPaymentId,
  type ConfirmPaymentInput,
  type IndeterminateReason,
  type NormalizedApprovedPayment,
  type NormalizedMethodType,
  type ProviderConfirmResult,
  type ProviderLookupResult,
  type ReportedPaymentState,
  type UnmappedField,
} from "./types";

// ───────────────────────────── request building ─────────────────────────────

export interface TossRequest {
  method: "POST" | "GET";
  /** Path below https://api.tosspayments.com */
  path: string;
  /** Non-secret headers. The adapter adds `Authorization: Basic base64(secretKey + ":")` itself. */
  headers: Record<string, string>;
  body: string | null;
}

export function buildTossConfirmRequest(input: ConfirmPaymentInput): TossRequest {
  assertConfirmInput(input);
  if (input.amount > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError("amount exceeds the JSON-safe integer range");
  return {
    method: "POST",
    path: "/v1/payments/confirm",
    headers: { "Content-Type": "application/json", "Idempotency-Key": input.idempotencyKey },
    body: JSON.stringify({ paymentKey: input.providerPaymentId, orderId: input.merchantPaymentRef, amount: Number(input.amount) }),
  };
}

export function buildTossLookupRequest(providerPaymentId: string): TossRequest {
  assertProviderPaymentId(providerPaymentId);
  return { method: "GET", path: `/v1/payments/${encodeURIComponent(providerPaymentId)}`, headers: {}, body: null };
}

// ───────────────────────────── transport outcome ─────────────────────────────

/** What the adapter's HTTP layer observed. `timeout` = no complete answer in time (the request may have been processed). */
export type TossHttpOutcome =
  | { kind: "response"; status: number; body: string }
  | { kind: "transport_error" }
  | { kind: "timeout" };

// ───────────────────────────── method / code tables ─────────────────────────────

/** Toss `method` labels (Payment object). Only these two are methods NAZIR sells with (D-005, D-011). */
const TOSS_METHOD: Readonly<Record<string, NormalizedMethodType>> = {
  카드: "CARD",
  간편결제: "EASY_PAY",
  가상계좌: "DISALLOWED",
  휴대폰: "DISALLOWED",
  계좌이체: "DISALLOWED",
  문화상품권: "DISALLOWED",
  도서문화상품권: "DISALLOWED",
  게임문화상품권: "DISALLOWED",
};

/** Card issuer codes (기관 코드 › 카드사 코드; responses always carry the two-digit code) → Toss English code. */
const TOSS_CARD_ISSUER: Readonly<Record<string, string>> = {
  "3K": "IBK_BC",
  "46": "GWANGJUBANK",
  "71": "LOTTE",
  "30": "KDBBANK",
  "31": "BC",
  "51": "SAMSUNG",
  "38": "SAEMAUL",
  "41": "SHINHAN",
  "62": "SHINHYEOP",
  "36": "CITI",
  "33": "WOORI",
  W1: "WOORI",
  "37": "POST",
  "39": "SAVINGBANK",
  "35": "JEONBUKBANK",
  "42": "JEJUBANK",
  "15": "KAKAOBANK",
  "3A": "KBANK",
  "24": "TOSSBANK",
  "21": "HANA",
  "61": "HYUNDAI",
  "11": "KOOKMIN",
  "91": "NONGHYEOP",
  "34": "SUHYEOP",
  "6D": "DINERS",
  "4M": "MASTER",
  "3C": "UNIONPAY",
  "7A": "AMEX",
  "4J": "JCB",
  "4V": "VISA",
};

/** The normalised card company values NAZIR can receive (payment-method configuration validates against this). */
export const TOSS_CARD_COMPANIES: ReadonlySet<string> = new Set(Object.values(TOSS_CARD_ISSUER));

/**
 * Easy-pay provider codes (기관 코드 › 간편결제사 코드, Korean and English forms). The response form of
 * `easyPay.provider` is not confirmed (sandbox), so both are accepted. Values are NAZIR's normalised names; for the
 * Phase 1 providers they coincide with Toss's English codes (TOSSPAY, NAVERPAY — D-011). Others are recorded as facts
 * (A-034) and rejected by the domain's allow-list.
 */
const TOSS_EASY_PAY: Readonly<Record<string, string>> = {
  토스페이: "TOSSPAY",
  TOSSPAY: "TOSSPAY",
  네이버페이: "NAVERPAY",
  NAVERPAY: "NAVERPAY",
  삼성페이: "SAMSUNGPAY",
  SAMSUNGPAY: "SAMSUNGPAY",
  애플페이: "APPLEPAY",
  APPLEPAY: "APPLEPAY",
  엘페이: "LPAY",
  LPAY: "LPAY",
  카카오페이: "KAKAOPAY",
  KAKAOPAY: "KAKAOPAY",
  핀페이: "PINPAY",
  PINPAY: "PINPAY",
  페이코: "PAYCO",
  PAYCO: "PAYCO",
  SSG페이: "SSG",
  SSG: "SSG",
};

const TOSS_REPORTED_STATE: Readonly<Record<string, ReportedPaymentState>> = {
  READY: "READY",
  IN_PROGRESS: "AUTH_ONLY",
  WAITING_FOR_DEPOSIT: "WAITING_FOR_DEPOSIT",
  CANCELED: "CANCELED",
  PARTIAL_CANCELED: "PARTIAL_CANCELED",
  ABORTED: "ABORTED",
  EXPIRED: "EXPIRED",
};

/** 결제 승인 error codes that document a refusal of the approval itself (4xx). See the module comment. */
export const TOSS_CONFIRM_DECLINE_CODES: ReadonlySet<string> = new Set([
  "REJECT_CARD_PAYMENT",
  "REJECT_CARD_COMPANY",
  "REJECT_ACCOUNT_PAYMENT",
  "REJECT_TOSSPAY_INVALID_ACCOUNT",
  "INVALID_REJECT_CARD",
  "INVALID_STOPPED_CARD",
  "INVALID_CARD_EXPIRATION",
  "INVALID_CARD_NUMBER",
  "INVALID_CARD_LOST_OR_STOLEN",
  "INVALID_PASSWORD",
  "INVALID_AUTHORIZE_AUTH",
  "EXCEED_MAX_DAILY_PAYMENT_COUNT",
  "EXCEED_MAX_PAYMENT_AMOUNT",
  "EXCEED_MAX_MONTHLY_PAYMENT_AMOUNT",
  "EXCEED_MAX_ONE_DAY_AMOUNT",
  "EXCEED_MAX_AMOUNT",
  "EXCEED_MAX_AUTH_COUNT",
  "EXCEED_MAX_ONE_DAY_WITHDRAW_AMOUNT",
  "EXCEED_MAX_ONE_TIME_WITHDRAW_AMOUNT",
  "EXCEED_MAX_CARD_INSTALLMENT_PLAN",
  "NOT_SUPPORTED_INSTALLMENT_PLAN_CARD_OR_MERCHANT",
  "INVALID_CARD_INSTALLMENT_PLAN",
  "NOT_SUPPORTED_MONTHLY_INSTALLMENT_PLAN",
  "NOT_ALLOWED_POINT_USE",
  "BELOW_MINIMUM_AMOUNT",
  "RESTRICTED_TRANSFER_ACCOUNT",
  "INVALID_ACCOUNT_INFO_RE_REGISTER",
  "NOT_AVAILABLE_PAYMENT",
  "NOT_AVAILABLE_BANK",
  "FDS_ERROR",
]);

const CONFIRM_INDETERMINATE_CODES: Readonly<Record<string, IndeterminateReason>> = {
  ALREADY_PROCESSED_PAYMENT: "already_processed",
  ALREADY_PROCESSING_REQUEST: "processing",
  IDEMPOTENT_REQUEST_PROCESSING: "processing",
  NOT_FOUND_PAYMENT: "not_found",
  NOT_FOUND_PAYMENT_SESSION: "not_found",
  EXPIRED_PAYMENT: "expired",
  PROVIDER_ERROR: "server_error",
  CARD_PROCESSING_ERROR: "server_error",
  UNAUTHORIZED_KEY: "auth_or_config",
  INVALID_API_KEY: "auth_or_config",
  INCORRECT_BASIC_AUTH_FORMAT: "auth_or_config",
  FORBIDDEN_REQUEST: "auth_or_config",
  INVALID_REQUEST: "auth_or_config",
  NOT_FOUND_TERMINAL_ID: "auth_or_config",
  INVALID_UNREGISTERED_SUBMALL: "auth_or_config",
  NOT_REGISTERED_BUSINESS: "auth_or_config",
};

// ───────────────────────────── helpers ─────────────────────────────

type Json = Record<string, unknown>;

function parseObject(body: string): Json | null {
  try {
    const v: unknown = JSON.parse(body);
    return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Json) : null;
  } catch {
    return null;
  }
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

/**
 * Toss `mId` (상점아이디, issued by Toss). The format is not specified in the official docs, so only a conservative
 * plausibility check is applied (printable identifier characters, bounded length); anything else is reported, never
 * replaced with a guess.
 */
const MERCHANT_ID = /^[A-Za-z0-9_.-]{1,64}$/;

/** ISO 8601 with an explicit offset, as Toss documents (`yyyy-MM-dd'T'HH:mm:ss±hh:mm`). */
const ISO_WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?([+-]\d{2}:\d{2}|Z)$/;

/** A provider message is forwarded only if it cannot carry card/phone/account numbers or e-mail addresses. */
function safeMessage(v: unknown): string | undefined {
  if (typeof v !== "string" || v.length === 0 || v.length > 200) return undefined;
  if (/[0-9]{9,}/.test(v) || v.includes("@") || /[\u0000-\u001f\u007f]/.test(v)) return undefined;
  return v;
}

function errorCode(body: string): string | null {
  const o = parseObject(body);
  const c = o ? str(o.code) : null;
  return c && /^[A-Z][A-Z0-9_]{1,99}$/.test(c) ? c : null;
}

// ───────────────────────────── normalisation ─────────────────────────────

export interface NormalizedMethod {
  methodType: NormalizedMethodType;
  methodRaw: string | null;
  cardCompany: string | null;
  easyPayProvider: string | null;
  unmapped: UnmappedField[];
}

/** Toss `method` / `card` / `easyPay` → NAZIR method facts (A-030, A-034, A-039). */
export function normalizeTossMethod(payment: Json): NormalizedMethod {
  const unmapped: UnmappedField[] = [];
  const raw = payment.method;
  let methodRaw: string | null = null;
  let methodType: NormalizedMethodType = "DISALLOWED";

  if (raw === null || raw === undefined) {
    unmapped.push({ field: "method", reason: "missing" });
  } else if (typeof raw !== "string") {
    unmapped.push({ field: "method", reason: "invalid_format" });
  } else {
    try {
      assertSafeRawMethod(raw);
      methodRaw = raw;
    } catch (e) {
      if (!(e instanceof PaymentMethodError)) throw e;
      unmapped.push({ field: "method", reason: "invalid_format" });
    }
    const mapped = Object.hasOwn(TOSS_METHOD, raw) ? TOSS_METHOD[raw] : undefined;
    if (mapped) methodType = mapped;
    else if (methodRaw !== null) unmapped.push({ field: "method", reason: "unknown_value" });
  }

  let cardCompany: string | null = null;
  const card = payment.card;
  if (card !== null && card !== undefined && typeof card === "object") {
    const code = str((card as Json).issuerCode);
    if (code === null) unmapped.push({ field: "cardCompany", reason: "missing" });
    else if (Object.hasOwn(TOSS_CARD_ISSUER, code)) cardCompany = TOSS_CARD_ISSUER[code];
    else unmapped.push({ field: "cardCompany", reason: "unknown_value" });
  } else if (methodType === "CARD") {
    unmapped.push({ field: "cardCompany", reason: "missing" });
  }

  let easyPayProvider: string | null = null;
  const easy = payment.easyPay;
  if (easy !== null && easy !== undefined && typeof easy === "object") {
    const p = str((easy as Json).provider);
    if (p === null) unmapped.push({ field: "easyPayProvider", reason: "missing" });
    else if (Object.hasOwn(TOSS_EASY_PAY, p)) easyPayProvider = TOSS_EASY_PAY[p];
    else unmapped.push({ field: "easyPayProvider", reason: "unknown_value" });
  } else if (methodType === "EASY_PAY") {
    unmapped.push({ field: "easyPayProvider", reason: "missing" });
  }

  if (methodType === "DISALLOWED") {
    // A method NAZIR does not sell with: keep the facts, drop the card/easy-pay detail it does not need.
    cardCompany = null;
    easyPayProvider = null;
  }
  return { methodType, methodRaw, cardCompany, easyPayProvider, unmapped };
}

export type NormalizedTossPayment =
  | { kind: "APPROVED"; payment: NormalizedApprovedPayment }
  | Extract<ProviderLookupResult, { kind: "REPORTED" }>
  | { kind: "UNREADABLE"; reason: string };

/** A Toss Payment object → approved facts, a reported non-approved state, or UNREADABLE. Does not compare with our DB. */
export function normalizeTossPayment(body: unknown): NormalizedTossPayment {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return { kind: "UNREADABLE", reason: "not_an_object" };
  const p = body as Json;
  const paymentKey = str(p.paymentKey);
  const status = str(p.status);
  if (paymentKey === null) return { kind: "UNREADABLE", reason: "payment_key_missing" };
  if (status === null) return { kind: "UNREADABLE", reason: "status_missing" };
  const orderId = str(p.orderId);

  if (status !== "DONE") {
    const state = Object.hasOwn(TOSS_REPORTED_STATE, status) ? TOSS_REPORTED_STATE[status] : undefined;
    if (!state) return { kind: "UNREADABLE", reason: "status_unknown" };
    const t = p.totalAmount;
    const c = str(p.currency);
    const m = p.mId;
    return {
      kind: "REPORTED",
      state,
      providerPaymentId: paymentKey,
      merchantPaymentRef: orderId,
      amount: typeof t === "number" && Number.isSafeInteger(t) && t >= 0 ? BigInt(t) : null,
      currency: c !== null && /^[A-Z]{3}$/.test(c) ? c : null,
      merchantId: typeof m === "string" && MERCHANT_ID.test(m) ? m : null,
    };
  }

  if (orderId === null) return { kind: "UNREADABLE", reason: "order_id_missing" };
  const total = p.totalAmount;
  if (typeof total !== "number" || !Number.isSafeInteger(total) || total <= 0) return { kind: "UNREADABLE", reason: "total_amount_invalid" };
  const currency = str(p.currency);
  if (currency === null || !/^[A-Z]{3}$/.test(currency)) return { kind: "UNREADABLE", reason: "currency_invalid" };

  const method = normalizeTossMethod(p);
  const unmapped = [...method.unmapped];

  let merchantId: string | null = null;
  const mid = p.mId;
  if (mid === null || mid === undefined || mid === "") unmapped.push({ field: "merchantId", reason: "missing" });
  else if (typeof mid !== "string" || !MERCHANT_ID.test(mid)) unmapped.push({ field: "merchantId", reason: "invalid_format" });
  else merchantId = mid;

  let approvedAt: Date | null = null;
  const at = str(p.approvedAt);
  if (at === null) unmapped.push({ field: "approvedAt", reason: "missing" });
  else if (!ISO_WITH_OFFSET.test(at) || Number.isNaN(Date.parse(at))) unmapped.push({ field: "approvedAt", reason: "invalid_format" });
  else approvedAt = new Date(at);

  // lastTransactionKey only — `transactionKey` is DEPRECATED (PROVIDERS §1.3) and deliberately ignored.
  let pgTransactionId: string | null = null;
  const tx = str(p.lastTransactionKey);
  if (tx === null) unmapped.push({ field: "pgTransactionId", reason: "missing" });
  else if (tx.length > 200 || /[^\x21-\x7e]/.test(tx)) unmapped.push({ field: "pgTransactionId", reason: "invalid_format" });
  else pgTransactionId = tx;

  return {
    kind: "APPROVED",
    payment: {
      providerPaymentId: paymentKey,
      merchantPaymentRef: orderId,
      merchantId,
      approvedAmount: BigInt(total),
      currency,
      approvedAt,
      pgTransactionId,
      methodType: method.methodType,
      methodRaw: method.methodRaw,
      cardCompany: method.cardCompany,
      easyPayProvider: method.easyPayProvider,
      unmapped,
    },
  };
}

// ───────────────────────────── response interpretation ─────────────────────────────

function transportReason(o: Exclude<TossHttpOutcome, { kind: "response" }>): IndeterminateReason {
  return o.kind === "timeout" ? "timeout" : "transport_error";
}

/** Interprets the answer to `POST /v1/payments/confirm` for `input`. */
export function interpretTossConfirmResponse(input: ConfirmPaymentInput, outcome: TossHttpOutcome): ProviderConfirmResult {
  if (outcome.kind !== "response") return { kind: "INDETERMINATE", reason: transportReason(outcome) };
  const { status, body } = outcome;

  if (status === 200) {
    const n = normalizeTossPayment(parseObject(body));
    if (n.kind === "UNREADABLE") return { kind: "INDETERMINATE", reason: "unreadable" };
    if (n.kind === "REPORTED") return { kind: "INDETERMINATE", reason: "unexpected_status" };
    if (n.payment.providerPaymentId !== input.providerPaymentId || n.payment.merchantPaymentRef !== input.merchantPaymentRef)
      return { kind: "INDETERMINATE", reason: "response_mismatch" };
    return { kind: "APPROVED", payment: n.payment };
  }
  if (status === 429) return { kind: "INDETERMINATE", reason: "rate_limited" };
  if (status >= 500) return { kind: "INDETERMINATE", reason: "server_error" };
  if (status >= 400) {
    const code = errorCode(body);
    if (code === null) return { kind: "INDETERMINATE", reason: "unreadable" };
    if (TOSS_CONFIRM_DECLINE_CODES.has(code)) {
      const message = safeMessage(parseObject(body)?.message);
      return message === undefined ? { kind: "DECLINED", code } : { kind: "DECLINED", code, message };
    }
    return { kind: "INDETERMINATE", reason: Object.hasOwn(CONFIRM_INDETERMINATE_CODES, code) ? CONFIRM_INDETERMINATE_CODES[code] : "unclassified" };
  }
  return { kind: "INDETERMINATE", reason: "unexpected_status" };
}

/** Interprets the answer to `GET /v1/payments/{paymentKey}`. */
export function interpretTossLookupResponse(providerPaymentId: string, outcome: TossHttpOutcome): ProviderLookupResult {
  if (outcome.kind !== "response") return { kind: "INDETERMINATE", reason: transportReason(outcome) };
  const { status, body } = outcome;

  if (status === 200) {
    const n = normalizeTossPayment(parseObject(body));
    if (n.kind === "UNREADABLE") return n;
    const key = n.kind === "APPROVED" ? n.payment.providerPaymentId : n.providerPaymentId;
    if (key !== providerPaymentId) return { kind: "INDETERMINATE", reason: "response_mismatch" };
    return n;
  }
  if (status === 429) return { kind: "INDETERMINATE", reason: "rate_limited" };
  if (status >= 500) return { kind: "INDETERMINATE", reason: "server_error" };
  const code = errorCode(body);
  if (status === 404 && (code === "NOT_FOUND_PAYMENT" || code === "NOT_FOUND")) return { kind: "NOT_FOUND" };
  if (code === "FORBIDDEN_CONSECUTIVE_REQUEST") return { kind: "INDETERMINATE", reason: "rate_limited" };
  if (status === 401 || code === "UNAUTHORIZED_KEY" || code === "INCORRECT_BASIC_AUTH_FORMAT") return { kind: "INDETERMINATE", reason: "auth_or_config" };
  if (status >= 400 && code === null) return { kind: "INDETERMINATE", reason: "unreadable" };
  return { kind: "INDETERMINATE", reason: status >= 400 ? "unclassified" : "unexpected_status" };
}
