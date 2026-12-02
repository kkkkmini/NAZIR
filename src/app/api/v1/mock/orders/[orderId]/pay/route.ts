import {connection} from "next/server";
import {getRuntimeConfig} from "@/server/config/server-config";
import {startPaymentAppDeps} from "@/server/payments/payment-app-deps";
import {handleMockBrowserPayment,mockBrowserPaymentEnabled} from "@/server/payments/mock-browser-route";
export async function POST(request:Request,ctx:RouteContext<"/api/v1/mock/orders/[orderId]/pay">){
  await connection();
  const {orderId}=await ctx.params;
  try {
    return await handleMockBrowserPayment(request,orderId,{
      enabled:()=>process.env.NAZIR_RUNTIME_ENV==="test" && process.env.VERCEL_ENV!=="production" &&
        process.env.NAZIR_MOCK_BROWSER_PAYMENT_ENABLED==="true" && mockBrowserPaymentEnabled(process.env,getRuntimeConfig()),
      config:getRuntimeConfig,start:startPaymentAppDeps,
    });
  }catch{
    return Response.json({error:{code:"INTERNAL_ERROR",message:"테스트 결제 결과를 확인해 주세요.",details:{}}},{status:503,headers:{"Cache-Control":"no-store"}});
  }
}
