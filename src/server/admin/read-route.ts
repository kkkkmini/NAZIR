import { AppError } from '../lib/errors';
import type { Keyring } from '../lib/secrets';
import { isValidToken } from '../lib/cookies';
import { requireAdminInTx } from './session-store';
import { type AdminRouteDeps,response,unauthorized,unavailable,failure,token } from './auth-route';
import { type ListKind,parseList,listAdmin,adminDetail,adminSessionSeats } from './queries';
import { previewMockOrderContactAllowed } from './preview-email-otp';
export interface AdminReadDeps extends AdminRouteDeps { piiKeys:()=>Keyring; expireDue?: (target:ReadTarget)=>Promise<void> }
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
      if(target.kind==='seats')return adminSessionSeats(tx,target.id);
      if(target.id!==undefined)return adminDetail(tx,target.kind as Exclude<ListKind,'refunds'>,target.id,deps.piiKeys,showMockContact);
      return listAdmin(tx,target.kind,parseList(target.kind,new URL(request.url).searchParams),deps.piiKeys,showMockContact);
    });
    return data===null?unauthorized():response(data,200);
  }catch(error){return failure(error);}
}
