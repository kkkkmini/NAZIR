/** A-030 / A-058 policy snapshot (src/server/payments/policy-snapshot.ts): shape, validation, fail-closed reading. */
import { describe, expect, it } from "vitest";
import { allowListFromSnapshot, snapshotOf } from "@/server/payments/policy-snapshot";

const ALLOW = { card: true, cardCompanies: ["SHINHAN", "KOOKMIN"], easyPayProviders: ["TOSSPAY"] };
const EMPTY = { card: false, cardCompanies: [], easyPayProviders: [] };

describe("policy snapshot", () => {
  it("snapshotOf writes the v1 shape with copies of the lists", () => {
    const s = snapshotOf(ALLOW);
    expect(s).toEqual({ v: 1, ...ALLOW });
    expect(s.cardCompanies).not.toBe(ALLOW.cardCompanies);
  });
  it("snapshotOf refuses values outside the vocabularies (never stores a bad snapshot)", () => {
    expect(() => snapshotOf({ ...ALLOW, cardCompanies: ["NOT_A_CARD"] })).toThrow();
    expect(() => snapshotOf({ ...ALLOW, easyPayProviders: ["KAKAOPAY"] })).toThrow();
  });
  it("reading: ok → the stored list (object or JSON text); round trip", () => {
    expect(allowListFromSnapshot(snapshotOf(ALLOW))).toEqual({ status: "ok", allowList: ALLOW });
    expect(allowListFromSnapshot(JSON.stringify(snapshotOf(ALLOW)))).toEqual({ status: "ok", allowList: ALLOW });
  });
  it("missing (NULL, legacy rows) → EMPTY allow-list, status missing — never a fallback", () => {
    expect(allowListFromSnapshot(null)).toEqual({ status: "missing", allowList: EMPTY });
    expect(allowListFromSnapshot(undefined)).toEqual({ status: "missing", allowList: EMPTY });
  });
  it("invalid (version, keys, types, unknown or duplicate values, garbage) → EMPTY allow-list, status invalid", () => {
    const bad: unknown[] = [
      { ...snapshotOf(ALLOW), v: 2 },
      { ...snapshotOf(ALLOW), extra: true },
      { v: 1, card: true, cardCompanies: ["SHINHAN"] },
      { v: 1, card: "yes", cardCompanies: [], easyPayProviders: [] },
      { v: 1, card: true, cardCompanies: ["NOT_A_CARD"], easyPayProviders: [] },
      { v: 1, card: true, cardCompanies: ["SHINHAN", "SHINHAN"], easyPayProviders: [] },
      { v: 1, card: true, cardCompanies: [1], easyPayProviders: [] },
      [],
      "not json",
      42,
    ];
    for (const b of bad) expect(allowListFromSnapshot(b)).toEqual({ status: "invalid", allowList: EMPTY });
  });
});
