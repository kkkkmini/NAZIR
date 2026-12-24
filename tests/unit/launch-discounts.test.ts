import { describe, expect, it } from "vitest";
import { EARLY_BIRD_START, EARLY_BIRD_END, quoteLaunchDiscount, SPECIAL_DISCOUNTS } from "../../src/shared/launch-discounts";

describe("launch discounts", () => {
  it("uses inclusive start and exclusive end in KST", () => {
    expect(quoteLaunchDiscount({nowMs:Date.parse("2026-12-24T19:00:00+09:00"),seatCount:2})).toMatchObject({kind:"EARLY_BIRD",totalAmount:40000});
    for (const [nowMs, unitPrice] of [[EARLY_BIRD_START-1,40000],[EARLY_BIRD_START,20000],[EARLY_BIRD_END-1,20000],[EARLY_BIRD_END,40000]]) {
      expect(quoteLaunchDiscount({ nowMs, seatCount: 1 }).unitPrice).toBe(unitPrice);
    }
  });
  it("applies early bird before group and special benefits", () => {
    expect(quoteLaunchDiscount({nowMs:EARLY_BIRD_START,seatCount:10,requested:"HANDONG"})).toMatchObject({kind:"EARLY_BIRD",totalAmount:200000});
  });
  it("applies group automatically from four seats without stacking", () => {
    expect(quoteLaunchDiscount({nowMs:EARLY_BIRD_END,seatCount:3}).totalAmount).toBe(120000);
    expect(quoteLaunchDiscount({nowMs:EARLY_BIRD_END,seatCount:4,requested:"NAME_NA"})).toMatchObject({kind:"GROUP",totalAmount:100000});
  });
  it("applies special discounts without a separate evidence checkbox", () => {
    for (const requested of SPECIAL_DISCOUNTS) {
      expect(quoteLaunchDiscount({nowMs:EARLY_BIRD_END,seatCount:3,requested})).toMatchObject({kind:requested,totalAmount:75000});
      for (const seatCount of [1,2,3]) {
        expect(quoteLaunchDiscount({nowMs:EARLY_BIRD_END,seatCount,requested,evidenceAcknowledged:true})).toMatchObject({kind:requested,totalAmount:25000*seatCount,discountAmount:15000*seatCount});
      }
    }
  });
  it("rejects invalid counts", () => {
    for (const seatCount of [0,11,1.5,NaN]) expect(() => quoteLaunchDiscount({nowMs:EARLY_BIRD_END,seatCount})).toThrow();
  });
});
