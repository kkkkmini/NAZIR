/**
 * Payment reconciliation (거래 대사) — provider-neutral types (Step 6, user approval 2026-11-29: webhook-independent
 * operation, E-012 alternative). Compares the PG's transaction ledger (Toss `GET /v1/transactions`) with NAZIR's
 * payments and RECORDS mismatches for operator review. It never sells, issues tickets, fails, cancels or refunds
 * anything (Step 8 owns refunds, Step 9 owns workers / outbox fan-out).
 */

/** One PG transaction (an approval or a cancellation of a payment). Verbatim identifiers, normalised status. */
export interface PgTransaction {
  transactionKey: string;
  providerPaymentId: string;
  merchantPaymentRef: string;
  merchantId: string | null;
  /** DONE = approval; CANCELED / PARTIAL_CANCELED = cancellation; anything else is counted and ignored. */
  status: "DONE" | "CANCELED" | "PARTIAL_CANCELED" | "OTHER";
  statusRaw: string;
  amount: bigint;
  currency: string;
  transactionAt: Date;
  methodRaw: string | null;
}

export type TransactionPage =
  | { kind: "page"; items: PgTransaction[]; unreadable: number }
  | { kind: "failed"; reason: "rate_limited" | "timeout" | "transport_error" | "server_error" | "auth_or_config" | "unreadable" | "unexpected_status" };

export interface TransactionSource {
  /** Transactions with transactionAt in [from, to], after `startingAfter` (a transactionKey), at most `limit`. */
  fetchPage(q: { from: Date; to: Date; startingAfter: string | null; limit: number }): Promise<TransactionPage>;
}

/** What NAZIR knows about a payment, looked up by payment key, else by merchant reference. */
export interface KnownPayment {
  id: string;
  orderId: string;
  status: string;
  role: string | null;
  providerPaymentId: string | null;
  merchantPaymentRef: string;
  requestedAmount: bigint;
  approvedAmount: bigint | null;
  refundedAmount: bigint;
}

export interface PaymentReader {
  find(providerPaymentId: string, merchantPaymentRef: string): Promise<KnownPayment | null>;
}

export const FINDING_TYPES = [
  "UNKNOWN_APPROVAL", //        approved at the PG, no NAZIR payment
  "AMOUNT_MISMATCH", //         PG approval amount ≠ NAZIR approved (or requested) amount, or currency ≠ KRW
  "MERCHANT_ID_MISMATCH", //    PG mId not in the expected list
  "MISSED_APPROVAL", //         PG approved, NAZIR still CONFIRMING / UNKNOWN / READY / FAILED / CANCELED (recovery gap)
  "EXCESS_PAYMENT", //          PG approval of a NAZIR EXCESS payment (must stay under review until refunded)
  "EXTERNAL_CANCEL", //         PG cancellation NAZIR has not recorded as a refund (cancel outside NAZIR, or refund lag)
  "REFUND_MISMATCH", //         PG cancellation of a payment NAZIR does not consider approved, or refund amount differs
  "UNKNOWN_CANCEL", //          cancellation of a payment NAZIR does not know
] as const;
export type FindingType = (typeof FINDING_TYPES)[number];

export interface Finding {
  /** Idempotency key: the same PG transaction never produces the same finding twice. */
  dedupeKey: string;
  type: FindingType;
  transactionKey: string;
  providerPaymentId: string;
  merchantPaymentRef: string;
  paymentId: string | null;
  orderId: string | null;
  /** Non-sensitive facts only (amounts, statuses, ids). Never raw PG bodies or buyer data. */
  detail: Record<string, string | number | boolean | null>;
}

export interface Checkpoint {
  /** Everything with transactionAt < `until` has been reconciled (minus the overlap re-read each run). */
  until: Date;
  /** Window being processed and the last transactionKey done in it (restart resumes from here). */
  inProgress: { from: Date; to: Date; after: string | null } | null;
}

export interface ReconStore {
  /** Single-runner lease (a concurrent run returns false and does nothing). Expires on its own after ttlMs (crash). */
  acquireLease(ttlMs: number): Promise<boolean>;
  releaseLease(): Promise<void>;
  loadCheckpoint(): Promise<Checkpoint | null>;
  saveCheckpoint(c: Checkpoint): Promise<void>;
  /** Insert-if-absent by dedupeKey. Returns true when the finding is new. */
  recordFinding(f: Finding): Promise<boolean>;
}
