import { describe, expect, it, vi } from "vitest";
import { MockMirrorAdapter, type MirrorAdapter } from "../../../src/server/outbox/adapter";
import type { OutboxRepository } from "../../../src/server/outbox/failure-repository";
import type { ClaimedEvent } from "../../../src/server/outbox/repository";
import { decideFailure } from "../../../src/server/outbox/retry";
import { runOutboxBatch } from "../../../src/server/outbox/worker";

const policy = {leaseMs:60000,maxAttempts:3,baseDelayMs:1000,maxDelayMs:3000};
const created = {
  id:"event", aggregateId:"order", leaseToken:"lease", eventType:"ORDER_CREATED", version:BigInt(1), attemptCount:1,
  newerSent:false,exhausted:false,
  payload:{orderNumber:"NZ-202611-000001",status:"PENDING",showSessionId:"12345678-1234-1234-1234-123456789012",seatCount:1,totalAmount:40000,holdExpiresAt:"2026-11-29T00:07:00.000Z"},
} satisfies ClaimedEvent;
function repository(...events: ClaimedEvent[]) {
  return {
    claim:vi.fn(async () => events.shift() ?? null),
    complete:vi.fn<OutboxRepository["complete"]>(async () => true),
    fail:vi.fn<OutboxRepository["fail"]>(async () => true),
  } satisfies OutboxRepository;
}
describe("outbox retry and batch", () => {
  it("uses bounded exponential backoff", () => {
    const p = {...policy,maxAttempts:5};
    expect(decideFailure(1,"MIRROR_WRITE_FAILED",p)).toMatchObject({kind:"RETRY",delayMs:1000});
    expect(decideFailure(2,"MIRROR_WRITE_FAILED",p)).toMatchObject({kind:"RETRY",delayMs:2000});
    expect(decideFailure(3,"MIRROR_WRITE_FAILED",p)).toMatchObject({kind:"RETRY",delayMs:3000});
    expect(decideFailure(5,"MIRROR_WRITE_FAILED",p)).toMatchObject({kind:"DEAD"});
  });
  it("rejects invalid policy before claiming", async () => {
    const r = repository(created);
    await expect(runOutboxBatch(r,new MockMirrorAdapter(),{...policy,leaseMs:0},1)).rejects.toThrow();
    await expect(runOutboxBatch(r,new MockMirrorAdapter(),policy,501)).rejects.toThrow();
    expect(r.claim).not.toHaveBeenCalled();
  });
  it("sends a successful event and respects batch bounds", async () => {
    const r = repository(created,created);
    expect(await runOutboxBatch(r,new MockMirrorAdapter(),policy,1)).toMatchObject({claimed:1,sent:1});
    expect(r.complete).toHaveBeenCalledWith(created,"SENT");
    expect(r.claim).toHaveBeenCalledTimes(1);
  });
  it("treats a replay after mirror success as SENT", async () => {
    const mirror = new MockMirrorAdapter();
    await runOutboxBatch(repository(created),mirror,policy,1);
    const r = repository({...created,attemptCount:2});
    expect(await runOutboxBatch(r,mirror,policy,1)).toMatchObject({sent:1});
  });
  it("does not send a known superseded event or an exhausted crash", async () => {
    const a = {...created,newerSent:true};
    const b = {...created,exhausted:true,attemptCount:3};
    const r = repository(a,b);
    const mirror: MirrorAdapter = {apply:vi.fn()};
    expect(await runOutboxBatch(r,mirror,policy,2)).toMatchObject({superseded:1,dead:1});
    expect(mirror.apply).not.toHaveBeenCalled();
    expect(r.fail).toHaveBeenCalledWith(b,{kind:"DEAD",code:"LEASE_ATTEMPTS_EXHAUSTED"});
  });
  it("sanitizes mirror and payload failures and handles the final attempt", async () => {
    const invalid = {...created,payload:{phone:"secret"}};
    const final = {...created,attemptCount:3};
    const r = repository(invalid,final);
    const mirror: MirrorAdapter = {apply:vi.fn(async () => {throw new Error("private");})};
    expect(await runOutboxBatch(r,mirror,policy,2)).toMatchObject({retry:1,dead:1});
    expect(r.fail).toHaveBeenNthCalledWith(1,invalid,{kind:"RETRY",code:"INVALID_OUTBOX_EVENT",delayMs:1000});
    expect(r.fail).toHaveBeenNthCalledWith(2,final,{kind:"DEAD",code:"MIRROR_WRITE_FAILED"});
  });
  it("reports a lost lease rather than claiming delivery was acknowledged", async () => {
    const r = repository(created);
    r.complete.mockResolvedValue(false);
    expect(await runOutboxBatch(r,new MockMirrorAdapter(),policy,1)).toMatchObject({sent:0,lostLease:1});
  });
  it("does not convert a failed DB acknowledgement into a mirror failure", async () => {
    const r = repository(created);
    r.complete.mockRejectedValue(new Error("DB down"));
    await expect(runOutboxBatch(r,new MockMirrorAdapter(),policy,1)).rejects.toThrow("DB down");
    expect(r.fail).not.toHaveBeenCalled();
  });
});

it("strict mirror supersession failure is surfaced instead of acknowledging a missing row",async()=>{
 const event={...created,newerSent:true};
 const r=repository(event);
 const mirror:MirrorAdapter={apply:vi.fn(),verifySupersession:vi.fn(async()=>{throw new Error("missing row");})};
 expect(await runOutboxBatch(r,mirror,policy,1)).toMatchObject({dead:1,superseded:0});
 expect(r.complete).not.toHaveBeenCalled();expect(mirror.apply).not.toHaveBeenCalled();
});
