/** Agreed fee ceilings, based on the official performance-industry dispute
 * resolution schedule. These are not a command to charge: the current live
 * policy remains full refund until prospective contract/settlement readiness.
 */
export const STANDARD_REFUND_TARIFF = [
  { label: "공연 10일 전까지", minDays: 10, feeRate: 0 },
  { label: "공연 9~7일 전", minDays: 7, feeRate: 10 },
  { label: "공연 6~3일 전", minDays: 3, feeRate: 20 },
  { label: "공연 2~1일 전", minDays: 1, feeRate: 30 },
  { label: "공연 당일 시작 전", minDays: 0, feeRate: 90 },
] as const;
