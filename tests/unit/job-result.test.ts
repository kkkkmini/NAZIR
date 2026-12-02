import {describe,expect,it} from "vitest";
import {jobResponseFailed} from "../../src/server/jobs/job-result";
const expiry={scanned:0,expired:0,releasedSeats:0,alreadyEnded:0,notDue:0,needsReview:0,failed:0};
const recovery={claimed:0,prolonged:0,providerAvailable:false,tx3:{scanned:0,unknown:0,other:0,errors:0},results:{approved:0,failed:0,rescheduled:0,lost_claim:0,error:0},escalation:{reviewErrors:0}};
const outbox={claimed:0,sent:0,superseded:0,retry:0,dead:0,lostLease:0};
const consistency={quotaMismatches:0,seatMismatches:0,orderMismatches:0,mockRecords:0,openedCases:0};
describe("scheduled response classification",()=>{
 it.each([["expire-orders",expiry],["recover-payments",recovery],["deliver-outbox",outbox],["check-consistency",consistency]] as const)("accepts clean %s",async(job,value)=>expect(await jobResponseFailed(job,Response.json(value))).toBe(false));
 it.each([{...expiry,needsReview:1},{...expiry,failed:1},{...expiry,failed:"0"},{},null])("fails malformed or unhealthy expiry %j",async value=>expect(await jobResponseFailed("expire-orders",Response.json(value))).toBe(true));
 it("fails a non-JSON 200",async()=>expect(await jobResponseFailed("expire-orders",new Response("invalid"))).toBe(true));
 it("fails HTTP 503",async()=>expect(await jobResponseFailed("expire-orders",Response.json(expiry,{status:503}))).toBe(true));
 it("fails prolonged unknown without provider",async()=>expect(await jobResponseFailed("recover-payments",Response.json({...recovery,prolonged:1}))).toBe(true));
 it("fails lost recovery claim",async()=>expect(await jobResponseFailed("recover-payments",Response.json({...recovery,results:{...recovery.results,lost_claim:1}}))).toBe(true));
 it("does not treat proven payment decline as job failure",async()=>expect(await jobResponseFailed("recover-payments",Response.json({...recovery,providerAvailable:true,results:{...recovery.results,failed:1}}))).toBe(false));
 it("fails retrying delivery",async()=>expect(await jobResponseFailed("deliver-outbox",Response.json({...outbox,retry:1}))).toBe(true));
 it("fails consistency mismatch even if review already exists",async()=>expect(await jobResponseFailed("check-consistency",Response.json({...consistency,seatMismatches:1}))).toBe(true));
});
