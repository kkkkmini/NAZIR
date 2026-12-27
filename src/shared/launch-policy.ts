/** REVIEW ONLY. Freeze a different version when the exact final texts are approved.
 * Do not relabel a QA acceptance as a real customer contract.
 */
export const LAUNCH_POLICY_VERSION = "QA_2026_12_20_V1";
export const LAUNCH_POLICY_EFFECTIVE_DATE = "2026년 12월 20일";
export const REFUND_PROCESSING_TEXT = "환불 신청 접수일로부터 3영업일 이내";
export const RETENTION_DAYS_AFTER_FINAL_PERFORMANCE = 30;
export const NAZIR_AGE_RATING = "만 8세 이상 관람가 (공연일 기준)";
export const DEPOSIT_REPORT_REQUIRED_TEXT = "입금 후 반드시 ‘입금완료 신고’ 버튼을 눌러 주세요.";
export const DEPOSIT_REPORT_CONFIRMATION_TEXT = "버튼을 누르셔야 입금 확인 및 예매 확정 절차가 진행됩니다.";
export const POLICY_ACKNOWLEDGEMENTS = [
  { key: "terms", label: "이용약관 및 취소·환불 규정을 확인하고 동의합니다." },
  { key: "privacy", label: "예매에 필요한 개인정보 수집·이용에 동의합니다." },
  { key: "guardian", label: "만 14세 이상이거나 만 14세 미만 관객을 대신해 예매하는 보호자입니다." },
] as const;

export type PolicyAcceptance = { version: string; terms: true; privacy: true; guardian: true };

/** Reject missing, unchecked, stale or malformed acknowledgements at the HTTP boundary. */
export function validPolicyAcceptance(value: unknown): value is PolicyAcceptance {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return Object.keys(v).sort().join(",") === "guardian,privacy,terms,version" &&
    v.version === LAUNCH_POLICY_VERSION && v.terms === true && v.privacy === true && v.guardian === true;
}
