import { describe, expect, it } from "vitest";
import { validateSettlementSnapshot } from "../../../src/server/outbox/settlement-snapshot";
const base={schemaVersion:2,orderNumber:"NZ-202611-000001",status:"PAID",originalSeatCount:4,refundedSeatCount:1,validTicketCount:3,originalAmount:400000,primaryApproved:400000,primaryRefunded:100000,primaryRemaining:300000,excessApproved:100000,excessRefunded:50000,latestRefundCompletedAt:"2026-11-30T00:00:00.000Z"};
describe("F04 v2 settlement snapshot",()=>{
  it("keeps cumulative primary/excess and original values separate, excluding extra fields",()=>{
    expect(validateSettlementSnapshot({...base,phone:"private",refundId:"private"})).toEqual(base);
  });
  it.each([{primaryRemaining:1},{primaryRefunded:400001},{excessRefunded:100001},{validTicketCount:4},{originalAmount:-1},{originalAmount:Number.MAX_SAFE_INTEGER+1},{latestRefundCompletedAt:"invalid"},{schemaVersion:1}])("rejects inconsistent snapshot %o",patch=>{
    expect(()=>validateSettlementSnapshot({...base,...patch})).toThrow("INVALID_SETTLEMENT_SNAPSHOT");
  });
});
