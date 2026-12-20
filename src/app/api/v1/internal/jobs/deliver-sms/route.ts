import {connection} from "next/server";
import {checkCronAuthorization} from "@/server/jobs/cron-auth";
import {runSmsJob} from "@/server/sms/worker";
export const maxDuration=60;
export async function GET(request:Request){
 await connection();
 const headers={"Cache-Control":"no-store"};
 const auth=checkCronAuthorization(request.headers,process.env.CRON_SECRET);
 if(!auth.ok)return Response.json({error:auth.code},{status:auth.status,headers});
 try{return Response.json(await runSmsJob(),{headers});}
 catch{console.error("SMS_JOB_FAILED");return Response.json({error:"SMS_JOB_FAILED"},{status:503,headers});}
}
