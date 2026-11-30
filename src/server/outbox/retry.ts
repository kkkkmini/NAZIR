import type { ClaimPolicy } from "./repository";
import { positiveInt } from "./repository";

export interface RetryPolicy extends ClaimPolicy {
  baseDelayMs: number;
  maxDelayMs: number;
}
/** Approved operational policy (Track C d2bc218). Not applied to isolated pilot or enabled schedules. */
export const APPROVED_SHEETS_RETRY_POLICY: Readonly<RetryPolicy> = Object.freeze({leaseMs: 60_000, maxAttempts: 8, baseDelayMs: 60_000, maxDelayMs: 1_800_000});
export const FAILURE_CODES = ["INVALID_OUTBOX_EVENT", "MIRROR_WRITE_FAILED", "LEASE_ATTEMPTS_EXHAUSTED"] as const;
export type FailureCode = (typeof FAILURE_CODES)[number];
export type FailureDecision =
  | { kind: "RETRY"; code: FailureCode; delayMs: number }
  | { kind: "DEAD"; code: FailureCode };
export function validateRetryPolicy(policy: RetryPolicy): void {
  if (![policy.leaseMs, policy.maxAttempts, policy.baseDelayMs, policy.maxDelayMs].every(positiveInt) ||
      policy.baseDelayMs > policy.maxDelayMs) throw new Error("INVALID_OUTBOX_POLICY");
}
/** No production defaults: deployment must supply reviewed parameters.
 * Even deterministic malformed events currently use the same bounded retry policy.
 */
export function decideFailure(attemptCount: number, code: FailureCode, policy: RetryPolicy): FailureDecision {
  validateRetryPolicy(policy);
  if (!positiveInt(attemptCount) || !FAILURE_CODES.includes(code)) throw new Error("INVALID_OUTBOX_FAILURE");
  if (attemptCount >= policy.maxAttempts) return { kind: "DEAD", code };
  return {kind: "RETRY", code, delayMs: Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** Math.min(attemptCount - 1, 31))};
}
