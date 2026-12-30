export const SURVEY_VERSION = "2026-12-30-v1";
export const SURVEY_NOTICE = "선택 설문으로 홍보 경로, 기타 입력 내용, 예매 식별값 및 응답 시각을 홍보 효과 분석에 이용합니다. 이름, 연락처, 종교는 입력하지 마세요. 공연 종료 후 30일까지 보유하며 응답하지 않아도 예매에 영향이 없습니다. 응답 삭제 또는 고객 문의로 철회할 수 있습니다.";
export const SURVEY_TRANSFER_NOTICE = "설문 제출 시 위 항목은 암호화 인터넷 전송으로 Vercel Inc. (privacy@vercel.com) 및 Neon Inc. (privacy@neon.tech)의 싱가포르 리전에서 처리·저장됩니다. 목적과 보유기간은 위와 같습니다. 공급자의 해외 지원·처리 및 백업 파기 조건은 활성화 전 별도 확인합니다. 국외 처리를 거부하면 설문은 저장하지 않으며 예매에는 영향이 없습니다.";
export const SURVEY_CODES = ["REFERRAL","ORGANIZATION","SOCIAL","SEARCH","OTHER","UNKNOWN"] as const;
export type SurveyCode = typeof SURVEY_CODES[number];
export type SurveySubmission = { code: SurveyCode; detail: string | null } | { withdraw: true };
export function parseSurveySubmission(raw: unknown): SurveySubmission | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const d = raw as Record<string, unknown>;
  if (d.withdraw === true && Object.keys(d).length === 1) return { withdraw: true };
  if (d.version !== SURVEY_VERSION || d.analytics !== true || d.overseas !== true || d.ageEligible !== true ||
    !SURVEY_CODES.includes(d.code as SurveyCode) || Object.keys(d).some(k=>!["version","analytics","overseas","ageEligible","code","detail"].includes(k))) return null;
  const code = d.code as SurveyCode;
  if (code !== "OTHER") return d.detail === undefined ? { code, detail: null } : null;
  if (typeof d.detail !== "string") return null;
  const detail = d.detail.normalize("NFKC").trim();
  if (!detail || detail.length > 60 || /[\u0000-\u001f\u007f@]|https?:|\d{4}/i.test(detail)) return null;
  return { code, detail };
}
