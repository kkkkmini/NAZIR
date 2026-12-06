import type { SqlExecutor } from '../db/sql';
import { AppError } from '../lib/errors';
import { isValidToken } from '../lib/cookies';
import { requireAdminInTx } from './session-store';
import { type AdminRouteDeps,response,unauthorized,unavailable,failure,token } from './auth-route';
import { UUID } from './queries';
const invalid=()=>new AppError('VALIDATION_FAILED','조회 조건이 올바르지 않습니다.');
export async function listAudit(tx:SqlExecutor,params:URLSearchParams){
  const allowed=['limit','offset','adminId','targetId','action'];
  for(const k of params.keys())if(!allowed.includes(k)||params.getAll(k).length!==1)throw invalid();
  function integer(key:string,d:number,min:number,max:number){const s=params.get(key);if(s===null)return d;if(!/^\d{1,6}$/.test(s)||Number(s)<min||Number(s)>max)throw invalid();return Number(s);}
  const limit=integer('limit',50,1,100),offset=integer('offset',0,0,10000);
  const where:string[]=[],values:unknown[]=[];
  for(const [key,col] of [['adminId','admin_id'],['targetId','target_id'],['action','action']] as const){
    const v=params.get(key);if(v===null)continue;
    if(key==='action'?!/^[A-Z_]{1,100}$/.test(v):!UUID.test(v))throw invalid();
    values.push(v);where.push(`l.${col}=$${values.length}${key==='action'?'':'::uuid'}`);
  }
  values.push(limit+1,offset);
  // Explicit allowlist: seat statuses/reasons only; no other raw JSON/evidence/PII fields.
  const rows=await tx(`SELECT l.id,l.admin_id AS "adminId",a.name AS "adminName",l.action,l.target_type AS "targetType",l.target_id AS "targetId",l.created_at AS "createdAt",CASE WHEN l.action IN ('SEAT_BLOCK','SEAT_UNBLOCK','RESERVE_RELEASE') THEN l.before_data->>'status' END AS "beforeStatus",CASE WHEN l.action IN ('SEAT_BLOCK','SEAT_UNBLOCK','RESERVE_RELEASE') THEN l.after_data->>'status' END AS "afterStatus",CASE WHEN l.action IN ('SEAT_BLOCK','SEAT_UNBLOCK','RESERVE_RELEASE') THEN left(l.after_data->>'reason',200) END AS reason FROM admin_audit_logs l LEFT JOIN admins a ON a.id=l.admin_id ${where.length?'WHERE '+where.join(' AND '):''} ORDER BY l.created_at DESC,l.id DESC LIMIT $${values.length-1}::int OFFSET $${values.length}::int`,values);
  return {items:rows.slice(0,limit),limit,offset,hasMore:rows.length>limit};
}
export async function handleAuditRead(request:Request,deps:AdminRouteDeps):Promise<Response>{
  try{
    if(!deps.allowPasswordOnly)return unavailable();
    const t=token(request);if(!isValidToken(t))return unauthorized();
    // Provisional conservative permission: SUPER_ADMIN only until Q-015.
    const data=await deps.tx(async tx=>await requireAdminInTx(tx,t,'AUDIT_READ',deps.allowPasswordOnly)?listAudit(tx,new URL(request.url).searchParams):null);
    return data?response(data,200):unauthorized();
  }catch(e){return failure(e);}
}
