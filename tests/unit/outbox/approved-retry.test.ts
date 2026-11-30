import { describe, expect, it } from "vitest";
import { APPROVED_SHEETS_RETRY_POLICY as policy, decideFailure } from "../../../src/server/outbox/retry";
describe("Track C approved Sheets retry", () => {
  it("uses seven bounded retry intervals after the initial transmission", () => {
    expect(Array.from({length:7}, (_,i)=>decideFailure(i+1,"MIRROR_WRITE_FAILED",policy))).toEqual([1,2,4,8,16,30,30].map(m=>({kind:"RETRY",code:"MIRROR_WRITE_FAILED",delayMs:m*60_000})));
    expect(decideFailure(8,"MIRROR_WRITE_FAILED",policy)).toEqual({kind:"DEAD",code:"MIRROR_WRITE_FAILED"});
  });
});
