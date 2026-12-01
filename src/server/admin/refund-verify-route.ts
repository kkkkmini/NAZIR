import { AppError } from '../lib/errors';
import { isValidToken } from '../lib/cookies';
import { type AdminRouteDeps,csrf,token,limitedText,response,failure,unauthorized,unavailable } from './auth-route';
import { lookupRefundEvidence,type RefundLookupPort } from './refund-lookup';
import { verifyAndSettleExcessRefund,verifyAndSettleSeatRefund } from './excess-settlement';
import { validCancelId } from './refund-verification';
import { UUID } from './queries';
export interface RefundVerifyRouteDeps extends AdminRouteDeps { provider:RefundLookupPort|null;seatSettlementEnabled?:boolean }
/** Only cancellation ID selection may come from the browser; evidence originates at the server port. */
export async function handleRefundVerify(request:Request,deps:RefundVerifyRouteDeps,id:string):Promise<Response>{
  const invalid=()=>new AppError('VALIDATION_FAILED','환불 검증 요청 형식이 올바르지 않습니다.');
  try{
    if(!deps.allowPasswordOnly)return unavailable();
    csrf(request,deps);
    const sessionToken=token(request);if(!isValidToken(sessionToken))return unauthorized();
    if(!UUID.test(id)||(request.headers.get('content-type')??'').split(';')[0].trim().toLowerCase()!=='application/json')throw invalid();
    let raw:unknown;try{raw=JSON.parse(await limitedText(request));}catch{throw invalid();}
    if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).some(k=>k!=='providerRefundId'))throw invalid();
    const selection=(raw as {providerRefundId?:unknown}).providerRefundId;
    if(selection!==undefined&&!validCancelId(selection))throw invalid();
    const found=await lookupRefundEvidence(deps,sessionToken,id,selection as string|undefined);
    if(found.kind==='UNAUTHORIZED')return unauthorized();
    if(found.kind==='ALREADY_COMPLETED')return response(found,200);
    if(found.kind!=='EVIDENCE_MATCHED')return response(found,200);
    // Separate transaction with fresh provider lookup: no quota lock inversion.
    const settled=await verifyAndSettleExcessRefund(deps,sessionToken,id);
    if(settled.kind==='UNAUTHORIZED')return unauthorized();
    if(settled.kind==='SETTLED')return response(settled,200);
    if(deps.seatSettlementEnabled===true&&settled.kind==='PENDING'&&settled.reason==='EXCESS_REFUND_NOT_READY'){
      const ordinary=await verifyAndSettleSeatRefund(deps,sessionToken,id);
      if(ordinary.kind==='UNAUTHORIZED')return unauthorized();
      return response(ordinary,200);
    }
    // Ordinary seat refunds remain VERIFYING unless the separate explicit gate is enabled.
    return response({...settled,evidenceMatched:true},200);
  }catch(error){return failure(error);}
}
