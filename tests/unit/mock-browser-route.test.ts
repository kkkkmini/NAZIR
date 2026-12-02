import {describe,expect,it,vi} from "vitest";
import {handleMockBrowserPayment,mockBrowserPaymentEnabled} from "../../src/server/payments/mock-browser-route";
import type {RuntimeConfig} from "../../src/server/config/runtime-config";
const rc:RuntimeConfig={runtimeEnv:"test",runtimeEnvAssumed:false,payment:{kind:"mock",stage:"MOCK",toss:null,methods:{enabled:["CARD"],cardCompanies:["SHINHAN"]}},identity:{kind:"mock",stage:"MOCK",nice:null},mockControlRoutesEnabled:true};
const env={NAZIR_RUNTIME_ENV:"test",NAZIR_MOCK_BROWSER_PAYMENT_ENABLED:"true",VERCEL_ENV:"preview"};
describe("mock browser payment gate",()=>{
  it("allows explicit test-only mock configuration",()=>expect(mockBrowserPaymentEnabled(env,rc)).toBe(true));
  it.each([{NAZIR_RUNTIME_ENV:"production"},{NAZIR_RUNTIME_ENV:"local"},{VERCEL_ENV:"production"},{NAZIR_MOCK_BROWSER_PAYMENT_ENABLED:"false"}])("refuses %j",override=>expect(mockBrowserPaymentEnabled({...env,...override},rc)).toBe(false));
  it("refuses a Toss runtime",()=>expect(mockBrowserPaymentEnabled(env,{...rc,payment:{...rc.payment,kind:"toss"}})).toBe(false));
  it("refuses real identity runtime",()=>expect(mockBrowserPaymentEnabled(env,{...rc,identity:{...rc.identity,kind:"nice"}})).toBe(false));
  const deps=()=>({enabled:()=>true,config:()=>rc,start:{security:vi.fn(),payment:vi.fn()},confirm:vi.fn()});
  const req=(body:unknown)=>new Request("https://test.invalid/api/v1/mock/orders/id/pay",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  it("does no work when disabled",async()=>{const d=deps();const r=await handleMockBrowserPayment(req({methodType:"CARD"}),"id",{...d,enabled:()=>false});expect(r.status).toBe(404);expect(d.start.payment).not.toHaveBeenCalled();});
  it.each([{methodType:"CARD",amount:1},{methodType:"CARD",paymentKey:"x"},{methodType:"CARD",fault:"decline"},{methodType:"EASY_PAY"},null])("rejects non-card or caller-controlled facts %j",async body=>{const d=deps();expect((await handleMockBrowserPayment(req(body),"id",d)).status).toBe(400);expect(d.start.payment).not.toHaveBeenCalled();expect(d.confirm).not.toHaveBeenCalled();});
  it("refuses missing configured card issuer",async()=>{const d=deps();expect((await handleMockBrowserPayment(req({methodType:"CARD"}),"id",{...d,config:()=>({...rc,payment:{...rc.payment,methods:{enabled:["CARD"],cardCompanies:[]}}})})).status).toBe(503);expect(d.start.payment).not.toHaveBeenCalled();});
});
