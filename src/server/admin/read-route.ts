import type { Keyring } from '../lib/secrets';
import { isValidToken } from '../lib/cookies';
import { requireAdminInTx } from './session-store';
import { type AdminRouteDeps,response,unauthorized,unavailable,failure,token } from './auth-route';
import { type ListKind,parseList,listAdmin,adminDetail,adminSessionSeats } from './queries';
export interface AdminReadDeps extends AdminRouteDeps { piiKeys:()=>Keyring }
export type ReadTarget={kind:ListKind;id?:never}|{kind:Exclude<ListKind,'refunds'>|'seats';id:string};
export async function handleAdminRead(request:Request,deps:AdminReadDeps,target:ReadTarget):Promise<Response>{
  try{
    if(!deps.allowPasswordOnly)return unavailable();
    const sessionToken=token(request);if(!isValidToken(sessionToken))return unauthorized();
    const data=await deps.tx(async tx=>{
      if(!await requireAdminInTx(tx,sessionToken,'READ',deps.allowPasswordOnly))return null;
      if(target.kind==='seats')return adminSessionSeats(tx,target.id);
      if(target.id!==undefined)return adminDetail(tx,target.kind as Exclude<ListKind,'refunds'>,target.id,deps.piiKeys);
      return listAdmin(tx,target.kind,parseList(target.kind,new URL(request.url).searchParams),deps.piiKeys);
    });
    return data===null?unauthorized():response(data,200);
  }catch(error){return failure(error);}
}
