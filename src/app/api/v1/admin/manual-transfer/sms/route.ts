import {connection} from "next/server";
import {transferAdminDeps} from "@/server/admin/manual-transfer-app-deps";
import {failure,response,token,unauthorized,unavailable} from "@/server/admin/auth-route";
import {requireAdminInTx} from "@/server/admin/session-store";
import {readSmsLedger} from "@/server/sms/ledger";
import {smsConfig} from "@/server/sms/config";
export async function GET(request:Request){
 await connection();
 try{
  const deps=transferAdminDeps(request);
  if(!deps.enabled()||!deps.allowPasswordOnly)return unavailable();
  const data=await deps.tx(async tx=>{
   const admin=await requireAdminInTx(tx,token(request),"BANK_RECEIPT_READ",deps.allowPasswordOnly,true);
   if(admin?.role!=="SUPER_ADMIN")return null;
   const config=smsConfig(process.env);
   return {mode:config?.mode??"off",dailyLimit:config?.dailyLimit??null,items:await readSmsLedger(tx)};
  });
  return data===null?unauthorized():response(data,200);
 }catch(e){return failure(e);}
}
