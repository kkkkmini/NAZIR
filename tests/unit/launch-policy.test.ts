import { describe, expect, it } from "vitest";
import { LAUNCH_POLICY_VERSION, validPolicyAcceptance, NAZIR_AGE_RATING, DEPOSIT_REPORT_REQUIRED_TEXT, DEPOSIT_REPORT_CONFIRMATION_TEXT } from "../../src/shared/launch-policy";
import { nazir } from "../../src/content/nazir";

const valid = { version: LAUNCH_POLICY_VERSION, terms: true, privacy: true, guardian: true };
describe("checkout policy acceptance", () => {
  it("accepts only the exact current version and positive confirmations", () => {
    expect(validPolicyAcceptance(valid)).toBe(true);
    for (const k of ["terms", "privacy", "guardian"] as const) {
      expect(validPolicyAcceptance({ ...valid, [k]: false })).toBe(false);
      const missing: Record<string, unknown> = { ...valid };
      delete missing[k];
      expect(validPolicyAcceptance(missing)).toBe(false);
      expect(validPolicyAcceptance({ ...valid, [k]: "true" })).toBe(false);
    }
    expect(validPolicyAcceptance({ ...valid, version: "OLD" })).toBe(false);
    expect(validPolicyAcceptance({ ...valid, extra: true })).toBe(false);
    expect(validPolicyAcceptance(null)).toBe(false);
    expect(validPolicyAcceptance([])).toBe(false);
  });
});


it("uses the same full-age rating in public show content", () => {
  expect(nazir.ageRating).toBe(NAZIR_AGE_RATING);
  expect(NAZIR_AGE_RATING).toBe("만 8세 이상 관람가 (공연일 기준)");
});
it("describes reporting as required for the confirmation process, not immediate confirmation", () => {
  expect(DEPOSIT_REPORT_REQUIRED_TEXT).toContain("반드시 ‘입금완료 신고’ 버튼");
  expect(DEPOSIT_REPORT_CONFIRMATION_TEXT).toContain("입금 확인 및 예매 확정 절차가 진행");
});
