import { describe, expect, it } from "vitest";
import { EARLY_BIRD_START, EARLY_BIRD_END, EARLY_BIRD_END_LABEL, quoteLaunchDiscount, SPECIAL_DISCOUNTS, DISCOUNT_INFO, discountLabel } from "../../src/shared/launch-discounts";

describe("launch discounts", () => {
  it("uses inclusive start and exclusive end in KST", () => {
    expect(quoteLaunchDiscount({nowMs:Date.parse("2026-12-24T19:00:00+09:00"),seatCount:2})).toMatchObject({kind:"EARLY_BIRD",totalAmount:40000});
    for (const [nowMs, unitPrice] of [[EARLY_BIRD_START-1,40000],[EARLY_BIRD_START,20000],[EARLY_BIRD_END-1,20000],[EARLY_BIRD_END,40000]]) {
      expect(quoteLaunchDiscount({ nowMs, seatCount: 1 }).unitPrice).toBe(unitPrice);
    }
  });
  it("ends the extended early bird period at midnight KST after December 28", () => {
    const cutoff = Date.parse("2026-12-29T00:00:00+09:00");
    expect(EARLY_BIRD_END).toBe(cutoff);
    expect(EARLY_BIRD_END_LABEL).toBe("12.28 24:00");
    expect(quoteLaunchDiscount({nowMs:Date.parse("2026-12-28T14:00:00+09:00"),seatCount:3}).totalAmount).toBe(60000);
    expect(quoteLaunchDiscount({nowMs:cutoff-1,seatCount:1}).unitPrice).toBe(20000);
    expect(quoteLaunchDiscount({nowMs:cutoff,seatCount:1}).unitPrice).toBe(40000);
    expect(quoteLaunchDiscount({nowMs:cutoff,seatCount:4}).unitPrice).toBe(25000);
  });
  it("applies early bird before group and special benefits", () => {
    expect(quoteLaunchDiscount({nowMs:EARLY_BIRD_START,seatCount:10,requested:"STUDENT"})).toMatchObject({kind:"EARLY_BIRD",totalAmount:200000});
  });
  it("applies group automatically from four seats without stacking", () => {
    expect(quoteLaunchDiscount({nowMs:EARLY_BIRD_END,seatCount:3}).totalAmount).toBe(120000);
    expect(quoteLaunchDiscount({nowMs:EARLY_BIRD_END,seatCount:4,requested:"NAME_NA"})).toMatchObject({kind:"GROUP",totalAmount:100000});
  });
  it("applies special discounts without a separate evidence checkbox", () => {
    for (const requested of SPECIAL_DISCOUNTS) {
      const familyMemberName = requested === "NAZIR_FAMILY" ? "테스트 배우" : undefined;
      expect(quoteLaunchDiscount({nowMs:EARLY_BIRD_END,seatCount:3,requested,familyMemberName})).toMatchObject({kind:requested,totalAmount:75000});
      for (const seatCount of [1,2,3]) {
        expect(quoteLaunchDiscount({nowMs:EARLY_BIRD_END,seatCount,requested,evidenceAcknowledged:true,familyMemberName})).toMatchObject({kind:requested,totalAmount:25000*seatCount,discountAmount:15000*seatCount});
      }
    }
  });
  it("requires a family member name only when the family benefit applies", () => {
    for (const familyMemberName of [undefined, "", "   ", "x".repeat(101)]) {
      expect(() => quoteLaunchDiscount({nowMs:EARLY_BIRD_END,seatCount:3,requested:"NAZIR_FAMILY",familyMemberName})).toThrow();
    }
    expect(quoteLaunchDiscount({nowMs:EARLY_BIRD_START,seatCount:3,requested:"NAZIR_FAMILY"}).totalAmount).toBe(60000);
    expect(quoteLaunchDiscount({nowMs:EARLY_BIRD_END,seatCount:4,requested:"NAZIR_FAMILY"}).kind).toBe("GROUP");
  });
  it("exposes exactly nine selectable promotions and keeps group automatic", () => {
    expect(SPECIAL_DISCOUNTS).toEqual(["NON_CAPITAL_REGION", "STUDENT", "HANDONG_ALUMNI", "YOUTH", "DISABILITY", "SENIOR", "NAME_NA", "PARTNER_CHURCH", "NAZIR_FAMILY"]);
    expect(discountLabel("YOUTH")).toBe("유스 할인");
    expect(discountLabel("HANDONG")).toBe("한동대학교 할인");
    expect(DISCOUNT_INFO.NON_CAPITAL_REGION.eligibility).toContain("서울·경기·인천 외");
    expect(DISCOUNT_INFO.DISABILITY.evidence).toContain("실물 복지카드");
    expect(DISCOUNT_INFO.SENIOR.eligibility).toBe("만 65세 이상");
    expect(DISCOUNT_INFO.YOUTH.evidence).toContain("건강보험증");
    for (const requested of SPECIAL_DISCOUNTS) {
      expect(quoteLaunchDiscount({nowMs:EARLY_BIRD_END,seatCount:4,requested})).toMatchObject({kind:"GROUP",totalAmount:100000,discountAmount:60000});
    }
    expect(() => quoteLaunchDiscount({nowMs:EARLY_BIRD_END,seatCount:1,requested:["STUDENT","YOUTH"] as never})).toThrow();
    expect(() => quoteLaunchDiscount({nowMs:EARLY_BIRD_END,seatCount:1,requested:"HANDONG" as never})).toThrow();
  });
  it("rejects invalid counts", () => {
    for (const seatCount of [0,11,1.5,NaN]) expect(() => quoteLaunchDiscount({nowMs:EARLY_BIRD_END,seatCount})).toThrow();
  });
});
