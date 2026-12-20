import {createHmac, randomBytes} from "node:crypto";
import type {SmsConfig} from "./config";
export type SmsKind = "CONFIRMED" | "REFUNDED" | "REMINDER";
export type SmsMessage = {id:string; to:string; text:string; type:"SMS"|"LMS"};
export type DeliveryResult = {status:"ACCEPTED"|"FAILED"|"UNKNOWN"|"MOCKED"|"SKIPPED"; messageId?:string; groupId?:string; failure?:string};
export function normalizePhone(value:string):string|null {
 const phone=value.replace(/[ -]/g,"");
 return /^010\d{8}$/.test(phone)?phone:null;
}
export function messageFor(kind:SmsKind, startsAt:Date):{text:string;type:"SMS"|"LMS"} {
 const date = new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Seoul",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(startsAt);
 const part=(key:string)=>date.find(p=>p.type===key)?.value??"";
 const time=part("month")+"/"+part("day")+" "+part("hour")+":"+part("minute");
 const prefix="[뮤지컬 나지르]";
 const body=kind==="CONFIRMED"?`${time} 예매 확정`:kind==="REFUNDED"?`${time} 환불 처리 완료`:`내일 ${time} 공연 안내`;
 const text=`${prefix} ${body}\nhttps://nazirticket.com/orders`;
 // Templates contain only ASCII and Hangul. SOLAPI uses EUC-KR (2 bytes per Hangul).
 const bytes=[...text].reduce((n,c)=>n+(c.charCodeAt(0)<128?1:2),0);
 return {text,type:bytes<=90?"SMS":"LMS"};
}
export function authHeader(key:string,secret:string,date=new Date().toISOString(),salt=randomBytes(16).toString("hex")) {
 return `HMAC-SHA256 apiKey=${key}, date=${date}, salt=${salt}, signature=${createHmac("sha256",secret).update(date+salt).digest("hex")}`;
}
const safeId=(v:unknown)=>typeof v==="string"&&/^[A-Za-z0-9_-]{1,80}$/.test(v)?v:undefined;
type ProviderMessage = {statusCode?:unknown; messageId?:unknown; customFields?:{nazirId?:unknown}};
export async function sendMessages(config:SmsConfig,messages:SmsMessage[],request:typeof fetch=fetch):Promise<Map<string,DeliveryResult>>{
 const fallback=(status:DeliveryResult["status"],failure?:string)=>new Map(messages.map(m=>[m.id,{status,failure}]));
 if(config.mode==="mock")return fallback("MOCKED");
 if(!config.apiKey||!config.apiSecret)return fallback("FAILED","CONFIG_INVALID");
 if(!messages.length)return new Map();
 try{
  const response=await request("https://api.solapi.com/messages/v4/send-many/detail",{
   method:"POST",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(8000),
   headers:{Authorization:authHeader(config.apiKey,config.apiSecret),"Content-Type":"application/json"},
   body:JSON.stringify({messages:messages.map(m=>({from:config.from,to:m.to,text:m.text,type:m.type,country:"82",customFields:{nazirId:m.id}})),showMessageList:true,allowDuplicates:true})
  });
  // Network timeout/5xx/ambiguous response: do not resend automatically (provider may have received it).
  if(!response.ok)return fallback([400,401,403,422].includes(response.status)?"FAILED":"UNKNOWN",`HTTP_${response.status}`);
  const data=await response.json() as {groupInfo?:{groupId?:unknown};messageList?:ProviderMessage[];failedMessageList?:ProviderMessage[]};
  const groupId=safeId(data.groupInfo?.groupId);
  const rows=[...(Array.isArray(data.messageList)?data.messageList:[]),...(Array.isArray(data.failedMessageList)?data.failedMessageList:[])];
  return new Map<string,DeliveryResult>(messages.map(m=>{
   const matches=rows.filter(r=>r.customFields?.nazirId===m.id);
   const r=matches.length===1?matches[0]:undefined;
   const code=String(r?.statusCode??"");
   const messageId=safeId(r?.messageId);
   if(/^\d{4}$/.test(code)&&(/^[123]\d{3}$/.test(code))&&!["2000","3000"].includes(code))return [m.id,{status:"FAILED",groupId,messageId,failure:code}];
   if(["2000","3000","4000"].includes(code)&&messageId)return [m.id,{status:"ACCEPTED",groupId,messageId}];
   return [m.id,{status:"UNKNOWN",groupId,messageId,failure:"RECEIPT_UNVERIFIED"}];
  }));
 }catch{return fallback("UNKNOWN","PROVIDER_UNCERTAIN");}
}
