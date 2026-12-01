/**
 * Payment-provider facts used as evidence around the confirm call (user decisions 2026-12-01, Sandbox SBX-06/07).
 *
 * 1. Pre-confirm binding check (`preConfirmCheck`): before Tx1 the success return looks the payment key up. Sandbox showed
 *    an authenticated, unapproved payment is visible (IN_PROGRESS) with its orderId, amount, currency and mId, so a key
 *    that is unknown, belongs to another order, another amount or another merchant is refused before anything is
 *    written. An already APPROVED payment of this order proceeds (replayed return / recovery race: Tx1 refuses or the
 *    fixed-key confirm replays the approval). A lookup that could not be read proceeds UNVERIFIED (logged): the return
 *    nonce and the 192-bit reference still guard it, and a flaky lookup must not break a normal (mobile) return.
 * 2. Expiry evidence (`expiryEvidence`): a confirm answered `expired` (Toss EXPIRED_PAYMENT) is evidence of failure only
 *    together with a lookup of the SAME payment key reporting ABORTED / EXPIRED for the SAME merchant reference, the
 *    expected amount in KRW and an expected MID. Anything missing or different → no evidence (the attempt stays
 *    UNKNOWN for recovery / review, A-058 ③). Never time alone.
 */
import type { BookingTxDeps } from "../booking/tx";
import type { PaymentProvider, ProviderLookupResult, ReportedPaymentState } from "./providers/types";
import { applyPaymentFailure, type FailureOutcome, type FailureSource } from "./tx-failure";

export interface AttemptFacts {
  providerPaymentId: string;
  merchantPaymentRef: string;
  /** The amount the attempt must carry (pre-confirm: the returned amount, which Tx1 then compares with the DB). */
  amount: bigint;
}

function sameFacts(l: Extract<ProviderLookupResult, { kind: "REPORTED" }>, a: AttemptFacts, mids: readonly string[]): boolean {
  return (
    l.providerPaymentId === a.providerPaymentId &&
    l.merchantPaymentRef === a.merchantPaymentRef &&
    l.amount !== undefined &&
    l.amount !== null &&
    l.amount === a.amount &&
    l.currency === "KRW" &&
    typeof l.merchantId === "string" &&
    mids.includes(l.merchantId)
  );
}

export type PreConfirmVerdict =
  | { kind: "PROCEED" }
  | { kind: "PROCEED_UNVERIFIED"; reason: string }
  | { kind: "REFUSE"; reason: "NOT_FOUND" | "MISMATCH" | "ENDED" };

/** Pure. See (1) above. */
export function preConfirmCheck(l: ProviderLookupResult, a: AttemptFacts, mids: readonly string[]): PreConfirmVerdict {
  if (l.kind === "APPROVED")
    return l.payment.providerPaymentId === a.providerPaymentId && l.payment.merchantPaymentRef === a.merchantPaymentRef ? { kind: "PROCEED" } : { kind: "REFUSE", reason: "MISMATCH" };
  if (l.kind === "NOT_FOUND") return { kind: "REFUSE", reason: "NOT_FOUND" };
  if (l.kind === "REPORTED") {
    if (l.state !== "READY" && l.state !== "AUTH_ONLY") return { kind: "REFUSE", reason: "ENDED" };
    return sameFacts(l, a, mids) ? { kind: "PROCEED" } : { kind: "REFUSE", reason: "MISMATCH" };
  }
  return { kind: "PROCEED_UNVERIFIED", reason: l.kind === "UNREADABLE" ? "unreadable" : l.reason };
}

/** Pure. See (2) above: the reported state when the lookup proves the expiry of THIS attempt, else null. */
export function expiryEvidence(l: ProviderLookupResult, a: AttemptFacts, mids: readonly string[]): ReportedPaymentState | null {
  if (l.kind !== "REPORTED" || (l.state !== "ABORTED" && l.state !== "EXPIRED")) return null;
  return sameFacts(l, a, mids) ? l.state : null;
}

/**
 * After a confirm answered `expired`: look the payment up and, with evidence, apply the failure (existing Tx — Step 5
 * hold rules: hold time left → order PENDING with its holds; expired → EXPIRED and released). No evidence → null
 * (nothing written). `amount` here is the attempt's DB amount.
 */
export async function applyExpiredConfirm(
  deps: { tx: BookingTxDeps; provider: PaymentProvider; expectedMerchantIds: readonly string[] },
  paymentId: string,
  a: AttemptFacts,
  source: FailureSource,
): Promise<FailureOutcome | null> {
  const l = await deps.provider.getPaymentByKey({ providerPaymentId: a.providerPaymentId });
  const state = expiryEvidence(l, a, deps.expectedMerchantIds);
  if (!state) {
    console.warn(`[payment-expiry] confirm expired but the lookup is not matching evidence payment=${paymentId} lookup=${l.kind}`);
    return null;
  }
  return applyPaymentFailure(deps.tx, { paymentId, evidence: { kind: "PROVIDER_REPORTED", state }, source });
}
