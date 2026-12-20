import "server-only";
import {bookingTxDeps} from "../booking/app-deps";
import {runBookingTx} from "../booking/tx";
import {loadKeyring} from "../lib/secrets";
import {decryptPii} from "../lib/crypto/pii";
import {smsConfig} from "./config";
import {claimMessages,finishMessage} from "./ledger";
import {messageFor,normalizePhone,sendMessages,type SmsMessage} from "./provider";

export async function runSmsJob(limit=500){
 const config=smsConfig(process.env);
 if(!config)return {enabled:false,claimed:0,accepted:0,failed:0,unknown:0,mocked:0,skipped:0};
 const keys=loadKeyring(process.env,"NAZIR_PII_ENC");
 const deps=bookingTxDeps();
 const candidates=await runBookingTx(deps,{name:"sms.claim",fn:tx=>claimMessages(tx,config,limit)});
 const messages:SmsMessage[]=[];
 const counts={enabled:true,claimed:candidates.length,accepted:0,failed:0,unknown:0,mocked:0,skipped:0};
 // Decrypt only in memory and pass only the destination and fixed template to the provider.
 for(const row of candidates){
  let phone:string|null=null;
  try{phone=normalizePhone(decryptPii(keys,"orders.customer_phone",row.customer_phone));}catch{/* erased or invalid contact */}
  if(phone)messages.push({id:row.id,to:phone,...messageFor(row.kind,row.starts_at)});
  else {await runBookingTx(deps,{name:"sms.skip",fn:tx=>finishMessage(tx,row.id,{status:"SKIPPED",failure:"CONTACT_UNAVAILABLE"})});counts.skipped++;}
 }
 // One bounded provider call, followed by a single DB transaction. No external I/O inside a DB transaction.
 const results=await sendMessages(config,messages);
 await runBookingTx(deps,{name:"sms.finish",fn:async tx=>{
  for(const [id,result] of results)await finishMessage(tx,id,result);
 }});
 for(const result of results.values())counts[result.status.toLowerCase() as "accepted"|"failed"|"unknown"|"mocked"|"skipped"]++;
 return counts;
}
