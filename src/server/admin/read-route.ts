import { AppError } from '../lib/errors';
import type { Keyring } from '../lib/secrets';
import { isValidToken } from '../lib/cookies';
import { requireAdminInTx } from './session-store';
import { type AdminRouteDeps,response,unauthorized,unavailable,failure,token,csrf,limitedText } from './auth-route';
import { type ListKind,parseList,listAdmin,adminDetail,adminSessionSeats,parseMockContactSearch,searchMockContacts } from './queries';
import { previewMockOrderContactAllowed,previewManualOrderContactAllowed } from './preview-email-otp';
export interface AdminReadDeps extends AdminRouteDeps { piiKeys:()=>Keyring; expireDue?: (target:ReadTarget)=>Promise<void>; limitContactSearch?: (adminId:string)=>Promise<void> }
export type ReadTarget={kind:ListKind;id?:never}|{kind:Exclude<ListKind,'refunds'>|'seats';id:string};
export async function handleAdminRead(request:Request,deps:AdminReadDeps,target:ReadTarget):Promise<Response>{
  try{
    if(!deps.allowPasswordOnly)return unavailable();
    const sessionToken=token(request);if(!isValidToken(sessionToken))return unauthorized();
    // Rehearsal fallback only: auth and read validation before invoking expiry outside admin locks.
    if(deps.expireDue&&(target.kind==='orders'||target.kind==='seats')){
      if(target.id!==undefined&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(target.id))return failure(new AppError('VALIDATION_FAILED','조회 조건이 올바르지 않습니다.'));
      if(target.id===undefined)parseList('orders',new URL(request.url).searchParams);
      if(!await deps.tx(tx=>requireAdminInTx(tx,sessionToken,'READ',deps.allowPasswordOnly)))return unauthorized();
      await deps.expireDue(target);
    }
    const data=await deps.tx(async tx=>{
      const admin=await requireAdminInTx(tx,sessionToken,'READ',deps.allowPasswordOnly);if(!admin)return null;
      const showMockContact=target.kind==='orders'&&previewMockOrderContactAllowed(process.env,admin);
      // Active staff and super admins with READ permission need manual booking contact details.
      // This does not grant PII_REVEAL or access to refund accounts or legacy PG contact data.
      const showManualContact=target.kind==="orders";
      if(target.kind==='seats')return adminSessionSeats(tx,target.id);
      if(target.id!==undefined)return adminDetail(tx,target.kind as Exclude<ListKind,'refunds'>,target.id,deps.piiKeys,showMockContact,showManualContact);
      return listAdmin(tx,target.kind,parseList(target.kind,new URL(request.url).searchParams),deps.piiKeys,showMockContact,showManualContact);
    });
    return data===null?unauthorized():response(data,200);
  }catch(error){return failure(error);}
}

/** POST only: never put a contact query in URL, audit payload, or log. */
export async function handleMockContactSearch(request:Request,deps:AdminReadDeps):Promise<Response>{
 try{
  if(!deps.allowPasswordOnly||!deps.expireDue||!deps.limitContactSearch)return unavailable();
  const sessionToken=token(request);if(!isValidToken(sessionToken))return unauthorized();
  csrf(request,deps);
  let body:unknown;try{body=JSON.parse(await limitedText(request));}catch{throw new AppError('VALIDATION_FAILED','검색 조건이 올바르지 않습니다.');}
  const {query,params}=parseMockContactSearch(body);
  const actor=await deps.tx(tx=>requireAdminInTx(tx,sessionToken,'READ',deps.allowPasswordOnly));
  if(!actor)return unauthorized();
  if(!previewMockOrderContactAllowed(process.env,actor)&&!previewManualOrderContactAllowed(process.env,actor))return response({error:{code:'ADMIN_PERMISSION_DENIED',message:'이 검색은 승인된 테스트 관리자만 사용할 수 있습니다.',details:{}}},403);
  await deps.limitContactSearch(actor.id);
  await deps.expireDue({kind:'orders'});
  const result=await deps.tx(async tx=>{
   const admin=await requireAdminInTx(tx,sessionToken,'READ',deps.allowPasswordOnly);
   if(!admin)return null;
   const manual=previewManualOrderContactAllowed(process.env,admin);
   if(!manual&&!previewMockOrderContactAllowed(process.env,admin))return null;
   const data=await searchMockContacts(tx,query,params,deps.piiKeys,manual);
   // Record access without the search term or returned personal data.
   await tx("INSERT INTO admin_audit_logs(admin_id,action,target_type,after_data) VALUES($1::uuid,'ORDER_CONTACT_SEARCH','ORDER',jsonb_build_object('resultCount',$2::int)) RETURNING id",[admin.id,data.items.length]);
   return data;
  });
  return result===null?unauthorized():response(result,200);
 }catch(error){return failure(error);}
}
