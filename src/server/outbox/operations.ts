import type { SqlExecutor } from "../db/sql";
import { checkCronAuthorization } from "../jobs/cron-auth";
import { inspectConsistency, type ConsistencySummary } from "./consistency";
import { loadMirrorHistory } from "./mirror-history";
import { compareMirror } from "./mirror-consistency";
import type { SheetSnapshot } from "./sheets-reader";
import type { OutboxRepository } from "./failure-repository";
import type { MirrorAdapter } from "./adapter";
import { APPROVED_SHEETS_RETRY_POLICY } from "./retry";
import { runOutboxBatch } from "./worker";

type Environment=Parameters<typeof inspectConsistency>[1];
export interface MirrorReader {read():Promise<SheetSnapshot>;}
export interface MirrorAuditSummary {
  checked:number; deferred:number; incompleteAggregates:number; unstable:boolean;
  issues:Record<string,number>;
}
/** A second DB snapshot detects changes during the external read. No orphan classification
 * on incomplete history, and no claim of a cross-system atomic snapshot. */
export async function auditMirror(sql:SqlExecutor,reader:MirrorReader,maxEvents:number):Promise<MirrorAuditSummary>{
  const first=await loadMirrorHistory(sql,maxEvents);
  const sheet=await reader.read();
  const last=await loadMirrorHistory(sql,maxEvents);
  const fingerprint=(h:typeof first)=>JSON.stringify(h,(_k,v)=>typeof v==="bigint"?v.toString():v);
  const unstable=fingerprint(first)!==fingerprint(last);
  const result:MirrorAuditSummary={checked:0,deferred:last.deferredOrderNumbers.length,incompleteAggregates:last.incompleteAggregates,unstable,issues:{}};
  if(unstable||last.incompleteAggregates>0)return result;
  const issues=compareMirror(last.expected,sheet,last.deferredOrderNumbers);
  result.checked=last.expected.length;
  for(const i of issues)result.issues[i.code]=(result.issues[i.code]??0)+1;
  return result;
}
export interface OperationalDeps {
  cronSecret:()=>string|undefined;
  sql:()=>SqlExecutor;
  environment:()=>Environment;
  delivery?:()=>Promise<{repository:OutboxRepository;mirror:MirrorAdapter;batchSize:number}|null>;
  audit?:()=>{reader:MirrorReader;maxEvents:number};
  enabled?:(kind:JobKind)=>boolean;
}
export type JobKind="outbox"|"consistency"|"mirror-audit";
const headers={"Cache-Control":"no-store"};
/** Operational handlers: scheduling, runtime dependencies and production adapter approval
 * are separate gates. Authentication runs before any DB/provider access. */
export async function handleOutboxJob(request:Request,kind:JobKind,deps:OperationalDeps):Promise<Response>{
  const auth=checkCronAuthorization(request.headers,deps.cronSecret());
  if(!auth.ok)return Response.json({error:{code:auth.code}},{status:auth.status,headers});
  if(request.method!=="GET")return Response.json({error:{code:"METHOD_NOT_ALLOWED"}},{status:405,headers});
  try{
    if(deps.enabled&&!deps.enabled(kind))return Response.json({error:{code:"JOB_UNAVAILABLE"}},{status:503,headers});
    if(kind==="consistency"){
      const summary:ConsistencySummary=await inspectConsistency(deps.sql(),deps.environment());
      return Response.json(summary,{headers});
    }
    if(kind==="outbox"&&deps.delivery){
      // Defense in depth: delivery is never enabled in production by this unwired milestone.
      if(deps.environment()==="production")return Response.json({error:{code:"JOB_UNAVAILABLE"}},{status:503,headers});
      const d=await deps.delivery();
      if(!d)return Response.json({error:{code:"JOB_UNAVAILABLE"}},{status:503,headers});
      return Response.json(await runOutboxBatch(d.repository,d.mirror,APPROVED_SHEETS_RETRY_POLICY,d.batchSize),{headers});
    }
    if(kind==="mirror-audit"&&deps.audit){
      const a=deps.audit();
      return Response.json(await auditMirror(deps.sql(),a.reader,a.maxEvents),{headers});
    }
    return Response.json({error:{code:"JOB_UNAVAILABLE"}},{status:503,headers});
  }catch{return Response.json({error:{code:"INTERNAL_ERROR"}},{status:500,headers});}
}
