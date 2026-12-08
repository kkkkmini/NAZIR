import "server-only";
import {getPrisma} from "../db/client";
import type {SqlExecutor} from "../db/sql";
import {operationalCronSecret,isManualJobCandidate,expiryJobScope,manualJobMonitoringEnabled} from "./manual-job-config";
import {checkCronAuthorization} from "./cron-auth";
import {jobResponseFailed} from "./job-result";
import {operationalEnvironment,consistencyEnabled,operationalDeliveryConfig} from "../outbox/operational-config";
import {finishJobRun,inspectJobHealth,queueReviewAlerts,startJobRun,type JobName} from "./monitoring";
const sql:SqlExecutor=(q,p)=>getPrisma().$queryRawUnsafe(q,...p);
const headers={"Cache-Control":"no-store"};
function enabled(){return isManualJobCandidate(process.env)?manualJobMonitoringEnabled(process.env):operationalEnvironment(process.env)!=="production"&&process.env.NAZIR_JOB_MONITOR_ENABLED==="true";}
export async function trackedJob(request:Request,job:JobName,run:()=>Promise<Response>):Promise<Response>{
  if(!enabled()||!checkCronAuthorization(request.headers,operationalCronSecret(process.env)).ok||request.method!=="GET")return run();
  let id:string|undefined;
  try{id=await startJobRun(sql,job);}catch{console.error("[job-monitor] start record unavailable",job);}
  let response:Response;
  try{response=await run();}catch(e){
    if(id)try{await finishJobRun(sql,id,"FAILED");}catch{console.error("[job-monitor] finish record unavailable",job);}
    throw e;
  }
  if(id)try{
    const failed=await jobResponseFailed(job,response);
    await finishJobRun(sql,id,failed?"FAILED":"SUCCESS");
  }catch{console.error("[job-monitor] finish record unavailable",job);}
  return response;
}
export async function handleMonitorJobs(request:Request):Promise<Response>{
  const auth=checkCronAuthorization(request.headers,operationalCronSecret(process.env));
  if(!auth.ok)return Response.json({error:{code:auth.code}},{status:auth.status,headers});
  if(request.method!=="GET")return Response.json({error:{code:"METHOD_NOT_ALLOWED"}},{status:405,headers});
  if(!enabled())return Response.json({error:{code:"JOB_UNAVAILABLE"}},{status:503,headers});
  try{
    const manual=isManualJobCandidate(process.env);
    const raw=(manual?process.env.NAZIR_TRANSFER_JOB_MONITOR_SINCE:process.env.NAZIR_JOB_MONITOR_SINCE)??"";
    const since=new Date(raw);
    if(!Number.isFinite(since.getTime())||since.toISOString()!==raw)throw new Error("INVALID_MONITOR_CONFIG");
    // Only jobs that the operator explicitly declares scheduled. No inferred activation.
    const names=((manual?process.env.NAZIR_TRANSFER_JOB_MONITOR_JOBS:process.env.NAZIR_JOB_MONITOR_JOBS)??"").split(",").filter(Boolean);
    if(manual&&(names.some(n=>!["expire-orders","deliver-outbox"].includes(n))||(names.includes("expire-orders")&&expiryJobScope(process.env)!=="manual")))throw new Error("JOB_DISABLED");
    if(!names.length||new Set(names).size!==names.length||names.some(n=>!["expire-orders","recover-payments","deliver-outbox","check-consistency"].includes(n)))throw new Error("INVALID_MONITOR_CONFIG");
    if(names.includes("check-consistency")&&!consistencyEnabled(process.env))throw new Error("JOB_DISABLED");
    if(names.includes("deliver-outbox")&&!operationalDeliveryConfig(process.env))throw new Error("JOB_DISABLED");
    const health=[];
    for(const name of names)health.push(await inspectJobHealth(sql,name as JobName,since));
    const reviewAlertsCreated=manual?0:await queueReviewAlerts(sql,100);
    return Response.json({health,reviewAlertsCreated},{headers});
  }catch{return Response.json({error:{code:"JOB_UNAVAILABLE"}},{status:503,headers});}
}
