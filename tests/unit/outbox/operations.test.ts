import {describe,expect,it,vi} from "vitest";
import {auditMirror,handleOutboxJob,type OperationalDeps} from "../../../src/server/outbox/operations";
import type {SqlExecutor} from "../../../src/server/db/sql";
const secret="x".repeat(32);
const request=(token?:string,method="GET")=>new Request("http://localhost/job",{method,headers:token?{Authorization:"Bearer "+token}:{}});
const event={aggregate_id:"a",event_type:"ORDER_CREATED",version:"1",status:"SENT",payload:{orderNumber:"NZ-202611-000001",status:"PENDING",showSessionId:"12345678-1234-1234-1234-123456789012",seatCount:1,totalAmount:40000,holdExpiresAt:"2026-11-29T00:07:00.000Z"}};
const reader={read:async()=>({rows:[],malformedRows:0})};
describe("operational safeguards",()=>{
  it("authenticates before touching dependencies",async()=>{
    const sql=vi.fn<OperationalDeps["sql"]>();
    const d:OperationalDeps={cronSecret:()=>secret,sql,environment:()=>"test"};
    expect((await handleOutboxJob(request(),"consistency",d)).status).toBe(401);
    expect((await handleOutboxJob(request(secret),"consistency",{...d,cronSecret:()=>undefined})).status).toBe(503);
    expect((await handleOutboxJob(request(secret,"POST"),"consistency",d)).status).toBe(405);
    expect(sql).not.toHaveBeenCalled();
  });
  it("refuses production delivery before constructing the adapter",async()=>{
    const delivery=vi.fn<NonNullable<OperationalDeps["delivery"]>>();
    const d:OperationalDeps={cronSecret:()=>secret,sql:vi.fn(),environment:()=>"production",delivery};
    expect((await handleOutboxJob(request(secret),"outbox",d)).status).toBe(503);
    expect(delivery).not.toHaveBeenCalled();
  });
  it("sanitizes internal errors and disables caching",async()=>{
    const d:OperationalDeps={cronSecret:()=>secret,sql:()=>{throw new Error("secret");},environment:()=>"test"};
    const r=await handleOutboxJob(request(secret),"consistency",d);
    expect(r.status).toBe(500);expect(r.headers.get("cache-control")).toBe("no-store");
    expect(await r.json()).toEqual({error:{code:"INTERNAL_ERROR"}});
  });
  it("reports only counts for stable history",async()=>{
    const sql:SqlExecutor=async<T>()=>[event] as T[];
    expect(await auditMirror(sql,reader,10)).toMatchObject({checked:1,unstable:false,issues:{MISSING_ROW:1}});
  });
  it("defers audit on a concurrent change or incomplete history",async()=>{
    let calls=0;
    const sql:SqlExecutor=async<T>()=>[{...event,status:++calls===1?"PROCESSING":"SENT"}] as T[];
    expect(await auditMirror(sql,reader,10)).toMatchObject({checked:0,unstable:true,issues:{}});
    const bad:SqlExecutor=async<T>()=>[{...event,version:"2"}] as T[];
    expect(await auditMirror(bad,reader,10)).toMatchObject({checked:0,incompleteAggregates:1,issues:{}});
  });
});


it("gates disabled jobs before database or adapter and uses approved eight-attempt policy",async()=>{
  const sql=vi.fn<OperationalDeps["sql"]>(), delivery=vi.fn<NonNullable<OperationalDeps["delivery"]>>();
  const d:OperationalDeps={cronSecret:()=>secret,sql,environment:()=>"preview",delivery,enabled:()=>false};
  expect((await handleOutboxJob(request(secret),"consistency",d)).status).toBe(503);
  expect((await handleOutboxJob(request(secret),"outbox",d)).status).toBe(503);
  expect(sql).not.toHaveBeenCalled();expect(delivery).not.toHaveBeenCalled();
  const claim=vi.fn(async()=>null);
  const repository={claim,complete:vi.fn(async()=>true),fail:vi.fn(async()=>true)};
  const r=await handleOutboxJob(request(secret),"outbox",{...d,enabled:()=>true,delivery:async()=>({repository,mirror:{apply:async()=>"APPLIED"},batchSize:1})});
  expect(r.status).toBe(200);
  expect(claim).toHaveBeenCalledWith({leaseMs:60000,maxAttempts:8,baseDelayMs:60000,maxDelayMs:1800000});
});
