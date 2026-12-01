import { createHash } from 'node:crypto';
import { AppError } from '../lib/errors';
import { isValidToken } from '../lib/cookies';
import { acquireIdempotency,completeIdempotency,idempotencyKeyHash,parseIdempotencyKey,requestHash } from '../booking/idempotency';
import { requireAdminInTx } from './session-store';
import { type AdminRouteDeps,response,unauthorized,unavailable,failure,token,csrf,limitedText } from './auth-route';
import { UUID } from './queries';
import { RefundLimitError,createRefundRequest,parseRefundRequest,withdrawRefund,refundReason } from './refund-request';
import { acknowledgeReview,parseReviewAction,reviewCapability } from './review-actions';
import { parsePgExecution, recordPgExecution, approveRefund } from './refund-verification';
import { requeueDeadOutbox } from './outbox-admin';
import {recordSeatRefundIntake,requireSeatRefundIntake} from './seat-refund-intake';
import {requeryReviewPayment} from './review-requery';
import type {RecoveryDeps} from '../payments/recovery';
export interface AdminRecoveryRouteDeps extends AdminRouteDeps {reviewRecovery?:()=>RecoveryDeps|null}
export type RecoveryTarget='refund-request'|'refund-intake'|'refund-approve'|'refund-withdraw'|'refund-pg-executed'|'outbox-retry'|'review-action';
async function body(request:Request):Promise<unknown>{
  const invalid=()=>new AppError('VALIDATION_FAILED','요청 형식이 올바르지 않습니다.');
  if((request.headers.get('content-type')??'').split(';')[0].trim().toLowerCase()!=='application/json')throw invalid();
  try{return JSON.parse(await limitedText(request));}catch{throw invalid();}
}
export async function handleAdminRecovery(request:Request,deps:AdminRecoveryRouteDeps,id:string,target:RecoveryTarget):Promise<Response>{
  try{
    if(!deps.allowPasswordOnly)return unavailable();
    csrf(request,deps);const sessionToken=token(request);if(!isValidToken(sessionToken))return unauthorized();
    if(!UUID.test(id))throw new AppError('VALIDATION_FAILED','식별자가 올바르지 않습니다.');
    id=id.toLowerCase();const raw=await body(request);
    if(target==='refund-request'){
      const r=parseRefundRequest(raw),key=parseIdempotencyKey(request.headers.get('idempotency-key'));
      const result=await deps.tx(async tx=>{
        const admin=await requireAdminInTx(tx,sessionToken,'REFUND_REQUEST',deps.allowPasswordOnly);if(!admin)return null;
        const record=await acquireIdempotency(tx,{scope:`admin.orders.${id}.refunds`,ownerKeyHash:createHash('sha256').update(`nazir:admin-idempotency:${admin.id}`).digest('hex'),keyHash:idempotencyKeyHash(key),requestHash:requestHash(r)});
        if(record.kind==='replay')return {body:record.responseBody,status:record.responseStatus};
        const data=await createRefundRequest(tx,id,r,admin.id);
        // Shared helper currently supports ORDER/PAYMENT only; reference parent ORDER, snapshot contains refund id.
        await completeIdempotency(tx,record.recordId,{resourceType:'ORDER',resourceId:id,responseStatus:201,responseBody:data});
        return {body:data,status:201};
      });
      return result?response(result.body,result.status):unauthorized();
    }
    if(target==='refund-intake'){
      const data=await deps.tx(async tx=>{
        const a=await requireAdminInTx(tx,sessionToken,'REFUND_REQUEST',deps.allowPasswordOnly,true);if(!a)return null;
        return recordSeatRefundIntake(tx,id,a.id,raw);
      });
      return data?response(data,200):unauthorized();
    }
    if(target==='refund-approve'){
      if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).length!==0)throw new AppError('VALIDATION_FAILED','요청 형식이 올바르지 않습니다.');
      const data=await deps.tx(async tx=>{const a=await requireAdminInTx(tx,sessionToken,'REFUND_APPROVE',deps.allowPasswordOnly);if(!a)return null;await requireSeatRefundIntake(tx,id);return approveRefund(tx,id,a.id);});
      return data?response(data,200):unauthorized();
    }
    if(target==='refund-pg-executed'){
      const input=parsePgExecution(raw);
      const data=await deps.tx(async tx=>{
        const admin=await requireAdminInTx(tx,sessionToken,'REFUND_RECORD',deps.allowPasswordOnly);
        if(!admin)return null;
        await requireSeatRefundIntake(tx,id);
        return recordPgExecution(tx,id,admin.id,input.providerRefundId);
      });
      return data?response(data,200):unauthorized();
    }
    if(target==='outbox-retry'){
      if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).length!==1||!Object.hasOwn(raw,'reason'))throw new AppError('VALIDATION_FAILED','요청 형식이 올바르지 않습니다.');
      const reason=refundReason((raw as {reason:unknown}).reason);
      const data=await deps.tx(async tx=>{const a=await requireAdminInTx(tx,sessionToken,'OUTBOX_RETRY',deps.allowPasswordOnly);return a?requeueDeadOutbox(tx,id,a.id,reason):null;});
      return data?response(data,200):unauthorized();
    }
    if(target==='refund-withdraw'){
      if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).length!==1||!Object.hasOwn(raw,'reason'))throw new AppError('VALIDATION_FAILED','요청 형식이 올바르지 않습니다.');
      const reason=refundReason((raw as {reason:unknown}).reason);
      const data=await deps.tx(async tx=>{const a=await requireAdminInTx(tx,sessionToken,'REFUND_WITHDRAW',deps.allowPasswordOnly);return a?withdrawRefund(tx,id,a.id,reason):null;});
      return data?response(data,200):unauthorized();
    }
    const r=parseReviewAction(raw);
    if(r.action==='REQUERY'){
      if(r.evidence!==undefined)throw new AppError('VALIDATION_FAILED','자동 재조회에는 수동 증빙을 사용할 수 없습니다.');
      const data=await requeryReviewPayment(deps,sessionToken,id,r.note,deps.reviewRecovery??(()=>null));
      return data?response(data,200):unauthorized();
    }
    const data=await deps.tx(async tx=>{
      const a=await requireAdminInTx(tx,sessionToken,reviewCapability(r.action),deps.allowPasswordOnly);if(!a)return null;
      if(r.action!=='ACKNOWLEDGE')throw new AppError('PROVIDER_UNAVAILABLE','결제 검토 기능이 아직 연결되지 않았습니다.');
      if(r.evidence!==undefined)throw new AppError('VALIDATION_FAILED','정보성 사안 종료에는 증빙이 필요하지 않습니다.');
      return acknowledgeReview(tx,id,a.id,r.note);
    });
    return data?response(data,200):unauthorized();
  }catch(error){
    if(error instanceof RefundLimitError)return response({error:{code:'REFUND_NOT_ELIGIBLE',message:'환불 가능 조건을 충족하지 않습니다.',details:{reason:error.reason}}},422);
    return failure(error);
  }
}
