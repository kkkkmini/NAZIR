import type { RuntimeConfig } from "../config/runtime-config";
import { FixedClock } from "../lib/clock";
import { handleStartPayment, type StartPaymentRouteDeps } from "./start-payment-route";
import type { StartPaymentBody } from "./start-payment";
import { approvalPolicyFor } from "./method-policy";
import { processSuccessReturn, type ConfirmFlowDeps } from "./confirm-flow";
import { MockPaymentProvider } from "./providers/mock";
import type { PaymentProvider } from "./providers/types";

type Env=Record<string,string|undefined>;
export function mockBrowserPaymentEnabled(env:Env,rc:RuntimeConfig):boolean {
  return env.NAZIR_RUNTIME_ENV==="test" && env.VERCEL_ENV!=="production" &&
    env.NAZIR_MOCK_BROWSER_PAYMENT_ENABLED==="true" && rc.runtimeEnv==="test" &&
    rc.mockControlRoutesEnabled && rc.payment.kind==="mock" && rc.identity.kind==="mock";
}
type Deps={
  enabled:()=>boolean;
  start:StartPaymentRouteDeps;
  config:()=>RuntimeConfig;
  confirm?:typeof processSuccessReturn;
};
const headers={"Cache-Control":"no-store"};
const invalid=()=>Response.json({error:{code:"VALIDATION_FAILED",message:"테스트 결제 요청 형식이 올바르지 않습니다.",details:{}}},{status:400,headers});
/** Explicit test-only browser entry; never accepts amount, payment key, arbitrary fault, or callback from a caller.
 * Existing start handler enforces browser/session/CSRF/ownership/rate limits/idempotency and all hold/sale rules.
 * No persistent simulated provider ledger: success only, no recovery guarantee for interrupted processes. */
export async function handleMockBrowserPayment(request:Request,orderId:string,deps:Deps):Promise<Response>{
  if(!deps.enabled())return new Response(null,{status:404,headers});
  if(request.method!=="POST")return new Response(null,{status:405,headers});
  if(!(request.headers.get("content-type")??"").toLowerCase().startsWith("application/json"))return invalid();
  let body:unknown;
  try {
    const reader=request.body?.getReader();if(!reader)return invalid();
    const chunks:Uint8Array[]=[];let length=0;
    while(true){const next=await reader.read();if(next.done)break;length+=next.value.byteLength;if(length>1024){await reader.cancel();return invalid();}chunks.push(next.value);}
    body=JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch{return invalid();}
  if(!body || typeof body!=="object" || Array.isArray(body) || Object.keys(body).length!==1 ||
    !("methodType" in body) || body.methodType!=="CARD")return invalid();
  const rc=deps.config();
  const issuer=rc.payment.methods.cardCompanies[0];
  if(rc.payment.kind!=="mock" || !rc.payment.methods.enabled.includes("CARD") || !issuer)
    return Response.json({error:{code:"PAYMENT_METHOD_UNAVAILABLE",message:"테스트 카드 결제를 설정해 주세요.",details:{}}},{status:503,headers});
  const startDeps=deps.start.payment();
  if(startDeps.provider!=="mock")return new Response(null,{status:404,headers});
  const forwarded=new Request(request.url,{method:"POST",headers:request.headers,body:JSON.stringify({methodType:"CARD"})});
  const started=await handleStartPayment(forwarded,{orderId},{security:deps.start.security,payment:()=>startDeps});
  if(!started.ok)return started;
  const result=await started.json() as StartPaymentBody;
  if(result.checkout.provider!=="MOCK" || !Number.isSafeInteger(result.checkout.amount.value) || result.checkout.amount.value<=0 ||
    result.orderId!==orderId.toLowerCase() || !Number.isFinite(Date.parse(result.serverNow)))throw new Error("MOCK_CHECKOUT_INVALID");
  // Deterministic per-attempt identifiers and timestamp on replay, including across separate server instances.
  const key="mock_browser_"+result.paymentId;
  const amount=BigInt(result.checkout.amount.value);
  const mock=new MockPaymentProvider("test",new FixedClock(result.serverNow));
  await mock.control.authorize({providerPaymentId:key,merchantPaymentRef:result.checkout.orderId,amount,
    method:{methodType:"CARD",methodRaw:"카드",cardCompany:issuer}});
  const provider:PaymentProvider={
    name:"MOCK",
    async confirm(input){
      const r=await mock.confirm(input);
      return r.kind==="APPROVED"?{kind:"APPROVED",payment:{...r.payment,pgTransactionId:key}}:r;
    },
    getPaymentByKey:input=>mock.getPaymentByKey(input),
  };
  const flow:ConfirmFlowDeps={tx:startDeps.tx,provider,policy:approvalPolicyFor(rc)};
  await (deps.confirm??processSuccessReturn)(flow,{provider:"MOCK",merchantPaymentRef:result.checkout.orderId,providerPaymentId:key,amount});
  // Do not imply approval from the HTTP result. The existing result page reads authoritative DB state.
  return Response.json({orderId:result.orderId,paymentId:result.paymentId,resultPath:"/booking/orders/"+result.orderId+"/result",simulation:true},{status:200,headers});
}
