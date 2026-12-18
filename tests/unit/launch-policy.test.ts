import { describe, expect, it } from "vitest";
import { LAUNCH_POLICY_VERSION, validPolicyAcceptance } from "../../src/shared/launch-policy";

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
