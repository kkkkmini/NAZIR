import { describe, expect, it } from "vitest";
import { calculateActiveRefund, daysBeforePerformanceKst, draftRefundRate, previewDraftRefund, REFUND_POLICY_VERSION } from "../../src/server/booking/refund-policy";

const starts = new Date("2027-02-12T19:00:00+09:00");
const lines = [{id:"C09",price:40000},{id:"C10",price:40000}];
const at = (day: number) => new Date(Date.UTC(2027,1,12-day,3));

describe("approved performance tariff ceilings (not yet charging)", () => {
  it.each([[30,0],[15,0],[14,0],[10,0],[9,10],[7,10],[6,20],[3,20],[2,30],[1,30],[0,90]])("D-%i => %i%%", (day, rate) => {
    expect(daysBeforePerformanceKst(starts,at(day))).toBe(day);
    expect(draftRefundRate(starts,at(day))).toBe(rate);
  });
  it("changes at KST midnight, not UTC or rolling 24h", () => {
    expect(draftRefundRate(starts,new Date("2027-02-02T23:59:59.999+09:00"))).toBe(0);
    expect(draftRefundRate(starts,new Date("2027-02-03T00:00:00+09:00"))).toBe(10);
  });
  it("calculates per ticket, with downward rounding", () => {
    expect(previewDraftRefund(lines,starts,at(5))).toMatchObject({kind:"PREVIEW",original:80000,fee:16000,total:64000});
    expect(previewDraftRefund([lines[0]],starts,at(1))).toMatchObject({total:28000,fee:12000});
    expect(previewDraftRefund([{id:"a",price:101},{id:"b",price:101}],starts,at(9))).toMatchObject({fee:20,total:182});
  });
  it("allows a positive same-day refund before start and separates after-start outcomes", () => {
    expect(previewDraftRefund(lines,starts,at(0))).toMatchObject({kind:"PREVIEW",total:8000,fee:72000});
    expect(previewDraftRefund(lines,starts,starts)).toEqual({kind:"AFTER_START"});
  });
  it("keeps live policy at zero fee regardless of draft amounts", () => {
    expect(calculateActiveRefund(lines)).toMatchObject({policyVersion:REFUND_POLICY_VERSION,original:80000,fee:0,feeRate:0,total:80000});
    expect(calculateActiveRefund([lines[0]]).items).toEqual([{id:"C09",price:40000,fee:0,amount:40000}]);
  });
  it("rejects invalid, duplicate or excessive amounts and invalid clocks", () => {
    expect(()=>calculateActiveRefund([])).toThrow();
    expect(()=>calculateActiveRefund([lines[0],lines[0]])).toThrow();
    expect(()=>calculateActiveRefund([{id:"a",price:-1}])).toThrow();
    expect(()=>calculateActiveRefund([{id:"a",price:1.5}])).toThrow();
    expect(()=>calculateActiveRefund(Array.from({length:11},(_,i)=>({id:String(i),price:40000})))).toThrow();
    expect(()=>draftRefundRate(starts,new Date(NaN))).toThrow();
  });
});
