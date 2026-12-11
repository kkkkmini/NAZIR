import { describe, expect, it } from "vitest";
import { DEMO_REFUND_ITEMS, demoRefundQuote, ticketCounts } from "@/components/orders/refund-preview-model";
describe("isolated customer refund preview",()=>{
  it("supports partial and full selection without duplicating a line",()=>{
    expect(demoRefundQuote(["demo-1","demo-1","unknown"])).toMatchObject({paid:40000,fee:0,refund:40000});
    expect(demoRefundQuote(["demo-1"]).retained.map(i=>i.id)).toEqual(["demo-2","demo-3"]);
    expect(demoRefundQuote(DEMO_REFUND_ITEMS.map(i=>i.id))).toMatchObject({paid:120000,refund:120000,retained:[]});
  });
  it("sums supplied fixture quote amounts, not current face prices or invented fees",()=>{
    expect(demoRefundQuote(["demo-1"],[{...DEMO_REFUND_ITEMS[0],paid:30000,feeRate:10,fee:3000,refund:27000}])).toMatchObject({paid:30000,fee:3000,refund:27000});
  });
  it("does not select ineligible tickets",()=>{
    expect(demoRefundQuote(["demo-1"],[{...DEMO_REFUND_ITEMS[0],eligible:false}]).selected).toEqual([]);
  });
  it("counts void and retained ticket states separately, without inferring refund settlement",()=>{
    expect(ticketCounts([{ticketStatus:"VOID"},{ticketStatus:"ISSUED"},{ticketStatus:"USED"},{ticketStatus:null}])).toEqual({voided:1,retained:2});
  });
});
