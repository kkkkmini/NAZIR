import {manualTransferPreviewAllowed} from "../config/manual-transfer-preview";
import {operationalCronSecret,expiryJobScope} from "./manual-job-config";
import {checkCronAuthorization} from "./cron-auth";
import {jobResponseFailed} from "./job-result";
type Env=Record<string,string|undefined>;
const headers={"Cache-Control":"no-store"};
export async function handleManualPreviewSchedule(request:Request,env:Env,expire:()=>Promise<Response>,deliver:()=>Promise<Response>){
 if(!manualTransferPreviewAllowed(env)||env.NAZIR_TRANSFER_SCHEDULE_PATH_ENABLED!=="true")return Response.json({error:{code:"JOB_UNAVAILABLE"}},{status:503,headers});
 const auth=checkCronAuthorization(request.headers,operationalCronSecret(env));
 if(!auth.ok)return Response.json({error:{code:auth.code}},{status:auth.status,headers});
 if(request.method!=="GET")return Response.json({error:{code:"METHOD_NOT_ALLOWED"}},{status:405,headers});
 const jobs=[] as {name:"expire-orders"|"deliver-outbox";run:()=>Promise<Response>}[];
 if(expiryJobScope(env)==="manual")jobs.push({name:"expire-orders",run:expire});
 if(env.NAZIR_TRANSFER_SHEETS_ENABLED==="true")jobs.push({name:"deliver-outbox",run:deliver});
 if(!jobs.length)return Response.json({error:{code:"JOB_UNAVAILABLE"}},{status:503,headers});
 const results=[] as {name:string;ok:boolean}[];
 for(const job of jobs){let ok=false;try{ok=!(await jobResponseFailed(job.name,await job.run()));}catch{/* report failure, still run independent job */}results.push({name:job.name,ok});}
 return Response.json({results},{status:results.every(x=>x.ok)?200:500,headers});
}
