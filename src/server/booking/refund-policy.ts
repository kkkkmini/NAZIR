/** Immutable Phase 1 internal rules identifier. Not legal disclosure evidence.
 * Null/unknown historical versions do not authorize fees. Phase 2 must bind approved
 * policy and actual contract delivery prospectively, independently of this marker.
 */
export const REFUND_POLICY_VERSION="E005_PHASE1_FULL_REFUND_V1";

/** Internal design target only (C_POLICY_CHANGE_20261201 §3.2).
 * Never use this identifier for order creation or public terms before approval.
 */
export const DRAFT_REFUND_POLICY_VERSION = "E005_DRAFT_GRADUATED_V1";
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function daysBeforePerformanceKst(startsAt: Date, receivedAt: Date): number {
  const day = (date: Date) => {
    if (!Number.isFinite(date.getTime())) throw new RangeError("Invalid refund time");
    return Math.floor((date.getTime() + KST_OFFSET_MS) / DAY_MS);
  };
  return day(startsAt) - day(receivedAt);
}

/** Arithmetic preview only, not a determination of a customer's legal entitlement.
 * Same-day zero refund is a review outcome and must never create a zero-value payout.
 */
export function draftRefundRate(startsAt: Date, receivedAt: Date): number | null {
  const d = daysBeforePerformanceKst(startsAt, receivedAt);
  if (receivedAt.getTime() >= startsAt.getTime()) return null;
  if (d >= 15) return 0;
  if (d >= 10) return 10;
  if (d >= 7) return 20;
  if (d >= 3) return 40;
  if (d === 2) return 60;
  if (d === 1) return 80;
  return 100;
}

type PricedLine = { id: string; price: number };
function calculateAmounts(lines: readonly PricedLine[], feeRate: number) {
  if (lines.length < 1 || lines.length > 10 || new Set(lines.map(line => line.id)).size !== lines.length)
    throw new RangeError("Invalid refund selection");
  if (!Number.isInteger(feeRate) || feeRate < 0 || feeRate > 100) throw new RangeError("Invalid refund rate");
  const items = lines.map(line => {
    if (!Number.isSafeInteger(line.price) || line.price <= 0) throw new RangeError("Invalid refund price");
    const fee = Number(BigInt(line.price) * BigInt(feeRate) / BigInt(100));
    return { id: line.id, price: line.price, fee, amount: line.price - fee };
  });
  const original = items.reduce((sum, line) => sum + line.price, 0);
  if (!Number.isSafeInteger(original)) throw new RangeError("Invalid refund total");
  const fee = items.reduce((sum, line) => sum + line.fee, 0);
  return { items, original, fee, feeRate, total: original - fee };
}

/** The only calculation allowed on live requests at present. No environment flag
 * can opt past contract disclosure, exceptions, or the full-price ledger invariant.
 */
export function calculateActiveRefund(lines: readonly PricedLine[]) {
  return { ...calculateAmounts(lines, 0), policyVersion: REFUND_POLICY_VERSION };
}

export function previewDraftRefund(lines: readonly PricedLine[], startsAt: Date, receivedAt: Date) {
  const feeRate = draftRefundRate(startsAt, receivedAt);
  if (feeRate === null) return { kind: "AFTER_START" as const };
  const amounts = calculateAmounts(lines, feeRate);
  return { kind: amounts.total === 0 ? "ZERO_REFUND_REVIEW" as const : "PREVIEW" as const,
    ...amounts, policyVersion: DRAFT_REFUND_POLICY_VERSION };
}
