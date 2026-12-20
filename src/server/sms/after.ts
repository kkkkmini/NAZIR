import "server-only";
import {after} from "next/server";
import {smsConfig} from "./config";
import {runSmsJob} from "./worker";
export async function withSms(result:Promise<Response>):Promise<Response>{
 const response=await result;
 if(response.ok&&smsConfig(process.env)){
  after(async()=>{try{await runSmsJob(25);}catch{console.error("SMS_JOB_FAILED");}});
 }
 return response;
}
