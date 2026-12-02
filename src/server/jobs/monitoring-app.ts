import "server-only";
import {getPrisma} from "../db/client";
import type {SqlExecutor} from "../db/sql";
import {checkCronAuthorization} from "./cron-auth";
import {operationalEnvironment,consistencyEnabled,operationalDeliveryConfig} from "../outbox/operational-config";
import {finishJobRun,inspectJobHealth,queueReviewAlerts,startJobRun,type JobName} from "./monitoring";
const sql:SqlExecutor=(q,p)=>getPrisma().$queryRawUnsafe(q,...p);
const headers={"Cache-Control":"no-store"};
function enabled(){return operationalEnvironment(process.env)!=="production"&&process.env.NAZIR_JOB_MONITOR_ENABLED==="true";}
export async function trackedJob(request:Request,job:JobName,run:()=>Promise<Response>):Promise<Response>{
  if(!enabled()||!checkCronAuthorization(request.headers,process.env.CRON_SECRET).ok||request.method!=="GET")return run();
  let id:string|undefined;
  try{id=await startJobRun(sql,job);}catch{console.error("[job-monitor] start record unavailable",job);}
  let response:Response;
  try{response=await run();}catch(e){
    if(id)try{await finishJobRun(sql,id,"FAILED");}catch{console.error("[job-monitor] finish record unavailable",job);}
    throw e;
  }
  if(id)try{
    let failed=!response.ok;
    if(response.ok){
      const s=await response.clone().json() as Record<string,unknown>;
      const results=s.results as Record<string,unknown>|undefined;
      const escalation=s.escalation as Record<string,unknown>|undefined;
      const tx3=s.tx3 as Record<string,unknown>|undefined;
      failed=Number(tx3?.errors??0)>0||Number(s.failed??0)>0||Number(s.dead??0)>0||Number(s.lostLease??0)>0||Number(results?.error??0)>0||Number(escalation?.reviewErrors??0)>0;
      if(job==="recover-payments"&&s.providerAvailable===false&&Number(s.prolonged??0)>0)failed=true;
    }
    await finishJobRun(sql,id,failed?"FAILED":"SUCCESS");
  }catch{console.error("[job-monitor] finish record unavailable",job);}
  return response;
}
export async function handleMonitorJobs(request:Request):Promise<Response>{
  const auth=checkCronAuthorization(request.headers,process.env.CRON_SECRET);
  if(!auth.ok)return Response.json({error:{code:auth.code}},{status:auth.status,headers});
  if(request.method!=="GET")return Response.json({error:{code:"METHOD_NOT_ALLOWED"}},{status:405,headers});
  if(!enabled())return Response.json({error:{code:"JOB_UNAVAILABLE"}},{status:503,headers});
  try{
    const raw=process.env.NAZIR_JOB_MONITOR_SINCE??"";
    const since=new Date(raw);
    if(!Number.isFinite(since.getTime())||since.toISOString()!==raw)throw new Error("INVALID_MONITOR_CONFIG");
    // Only jobs that the operator explicitly declares scheduled. No inferred activation.
    const names=(process.env.NAZIR_JOB_MONITOR_JOBS??"").split(",").filter(Boolean);
    if(!names.length||new Set(names).size!==names.length||names.some(n=>!["expire-orders","recover-payments","deliver-outbox","check-consistency"].includes(n)))throw new Error("INVALID_MONITOR_CONFIG");
    if(names.includes("check-consistency")&&!consistencyEnabled(process.env))throw new Error("JOB_DISABLED");
    if(names.includes("deliver-outbox")&&!operationalDeliveryConfig(process.env))throw new Error("JOB_DISABLED");
    const health=[];
    for(const name of names)health.push(await inspectJobHealth(sql,name as JobName,since));
    const reviewAlertsCreated=await queueReviewAlerts(sql,100);
    return Response.json({health,reviewAlertsCreated},{headers});
  }catch{return Response.json({error:{code:"JOB_UNAVAILABLE"}},{status:503,headers});}
}
