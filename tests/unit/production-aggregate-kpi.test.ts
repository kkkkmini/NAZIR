import {describe,expect,it,vi,beforeEach} from "vitest";
import {advance,channel,valid,bucketKst} from "@/shared/kpi";
import {aggregateKpiConfigured} from "@/server/config/aggregate-kpi";
import {POST} from "@/app/api/kpi/route";

const mocks=vi.hoisted(()=>({enabled:false,write:vi.fn(async()=>1),limit:vi.fn(async()=>{})}));
vi.mock("@/server/config/aggregate-kpi",async original=>({...await original<object>(),aggregateKpiEnabled:()=>mocks.enabled}));
vi.mock("@/server/db/client",()=>({getPrisma:()=>({$executeRaw:mocks.write})}));
vi.mock("@/server/rate-limit/app-deps",()=>({getRateLimit:()=>({config:{ipSource:{kind:"fixed",ip:"127.0.0.1"}},limiter:{enforce:mocks.limit}})}));
const base={
 VERCEL_ENV:"production",VERCEL_GIT_COMMIT_REF:"release/phase1",
 NAZIR_RUNTIME_ENV:"production",NAZIR_PROTECTED_PHASE1_QA:"true",
 PAYMENT_PROVIDER:"manual_transfer",IDENTITY_PROVIDER:"kakao",
 NAZIR_APP_ORIGIN:"https://nazirticket.com",NAZIR_ADMIN_APP_ORIGIN:"https://admin.nazirticket.com",
 DATABASE_URL:"postgresql://nazir_runtime@ep-summer-violet-bi1oir4c-pooler.c-5.ap-southeast-1.aws.neon.tech/nazir_production"
};
describe("data boundaries",()=>{
 it("only enables the production release against its approved runtime database",()=>{
  expect(aggregateKpiConfigured(base)).toBe(true);
  for(const env of [{VERCEL_ENV:"preview"},{VERCEL_GIT_COMMIT_REF:"staging/phase1"},{NAZIR_RUNTIME_ENV:"test"},{DATABASE_URL:"postgresql://nazir_runtime@wrong.invalid/nazir_production"},{NAZIR_AGGREGATE_KPI_DISABLED:"true"},{NAZIR_MANUAL_TRANSFER_DEV_ENABLED:"true"}])expect(aggregateKpiConfigured({...base,...env})).toBe(false);
 });
 it("accepts only enumerated tags, not full URLs or answers",()=>{
  expect(channel("?utm_source=group&utm_campaign=private@example.com&utm_content=date","https://google.com/private")).toEqual({source:"group",campaign:"none",creative:"date"});
  expect(channel("","https://naver.me/abc").source).toBe("naver");
  expect(channel("","https://fakegoogle.com").source).toBe("unknown");
  expect(valid([0,"none","none","none","none","OTHER"])).toBe(false);
  expect(valid([0,"person","winter","scene","mobile","visit"])).toBe(false);
  expect(valid([0,"group","none","none","mobile","visit"])).toBe(true);
  expect(valid([0,"group","none","none","mobile","visit","pii"])).toBe(false);
 });
 it("advances the funnel once in order",()=>expect(["visit","visit","order","start","seats","start","order"].reduce(advance,-1)).toBe(3));
 it("uses Korean time, rejecting future and very old events",()=>{
  const now=Date.parse("2027-01-01T15:00:00Z"),h=now/3600000;
  expect(bucketKst(h,now)).toEqual({day:"2027-01-02",hour:0});
  expect(bucketKst(h+1,now)).toBeNull();expect(bucketKst(h-25,now)).toBeNull();
 });
});
function req(body:unknown,headers:Record<string,string>={},origin="https://nazirticket.com"){
 return new Request(origin+"/api/kpi",{method:"POST",headers:{origin:"https://nazirticket.com","content-type":"application/json",...headers},body:JSON.stringify(body)});
}
const fields=()=>[Math.floor(Date.now()/3600000),"group","none","none","mobile","visit"];
beforeEach(()=>{mocks.enabled=true;vi.clearAllMocks()});
it("disabled environment, foreign origin and privacy signals never write",async()=>{
 mocks.enabled=false;expect((await POST(req(fields()))).status).toBe(404);
 mocks.enabled=true;
 expect((await POST(req(fields(),{origin:"https://foreign.invalid"}))).status).toBe(403);
 expect((await POST(req(fields(),{},"https://admin.nazirticket.com"))).status).toBe(403);
 expect((await POST(req(fields(),{"sec-gpc":"1"}))).status).toBe(204);
 expect(mocks.write).not.toHaveBeenCalled();
});
it("rejects invalid/large bodies, survey responses and identifiers",async()=>{
 expect((await POST(req([0,"none","none","none","none","OTHER"]))).status).toBe(400);
 expect((await POST(req("x".repeat(300)))).status).toBe(413);
 expect((await POST(req([...fields(),"order-id"]))).status).toBe(400);
 expect(mocks.write).not.toHaveBeenCalled();
});
it("increments a bucket after rate limiting",async()=>{
 expect((await POST(req(fields()))).status).toBe(204);
 expect(mocks.limit).toHaveBeenCalledOnce();
 expect(mocks.write).toHaveBeenCalledOnce();
});
