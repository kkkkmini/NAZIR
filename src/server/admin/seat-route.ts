import { AppError } from '../lib/errors';
import { isValidToken } from '../lib/cookies';
import { requireAdminInTx } from './session-store';
import { type AdminRouteDeps,response,unauthorized,unavailable,failure,token,csrf,limitedText } from './auth-route';
import { UUID } from './queries';
import { changeSeat,expiredSeatOrder,type SeatAction } from './seat-mutations';
export interface AdminSeatDeps extends AdminRouteDeps { expire:(id:string)=>Promise<unknown> }
export async function handleAdminSeat(request:Request,deps:AdminSeatDeps,id:string,action:SeatAction):Promise<Response>{
  try{
    if(!deps.allowPasswordOnly)return unavailable();
    csrf(request,deps);
    const sessionToken=token(request);if(!isValidToken(sessionToken))return unauthorized();
    const invalid=()=>new AppError('VALIDATION_FAILED','요청 형식이 올바르지 않습니다.');
    if(!UUID.test(id))throw invalid();
    const text=(await limitedText(request)).trim();
    let reason: string | undefined;
    if (text) {
      let body: unknown;
      try { body = JSON.parse(text); } catch { throw invalid(); }
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid();
      if (action === 'SEAT_UNBLOCK' && Object.keys(body).length === 1 && 'reason' in body && typeof body.reason === 'string') {
        reason = body.reason.trim();
      } else if (Object.keys(body).length) throw invalid();
    }
    if (action === 'SEAT_UNBLOCK' && !reason) throw invalid();
    // Authorized cleanup in a SEPARATE transaction. Re-check admin + seat + hold after cleanup.
    if(action==='SEAT_BLOCK'){
      const pre=await deps.tx(async tx=>{const a=await requireAdminInTx(tx,sessionToken,action,deps.allowPasswordOnly);return a?{expired:await expiredSeatOrder(tx,id)}:null;});
      if(!pre)return unauthorized();
      if(pre.expired)await deps.expire(pre.expired);
    }
    const result=await deps.tx(async tx=>{const a=await requireAdminInTx(tx,sessionToken,action,deps.allowPasswordOnly);return a?changeSeat(tx,id,action,a.id,reason):null;});
    return result===null?unauthorized():response(result,200);
  }catch(error){return failure(error);}
}
