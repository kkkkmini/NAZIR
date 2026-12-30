import "server-only";
import { BINDING_COOKIE, IDENTITY_SESSION_COOKIE, isValidBindingValue, isValidToken, readCookie } from "../lib/cookies";
import { sha256Hex } from "../lib/crypto/hmac";
import { assertCsrf } from "../lib/csrf";
import { AppError, toErrorResponse, retryAfterHeader } from "../lib/errors";
import { normalizeOrderId } from "../booking/order-read-access";
import { lockBookingSession } from "../booking/session-lock";
import { requireKakaoBookingIdentity } from "../booking/manual-transfer-customer";
import { runBookingTx, type BookingTxDeps } from "../booking/tx";
import type { OrderRouteDeps } from "../booking/order-route";
import { SURVEY_VERSION, parseSurveySubmission, type SurveySubmission } from "../../shared/order-source-survey";
import { MARKETING_RETENTION_END } from "../../shared/marketing";

export async function writeOrderSourceSurvey(deps: BookingTxDeps, orderId: string, session: {tokenHash: string; bindingHash: string}, answer: SurveySubmission) {
  return runBookingTx(deps,{name:"marketing.survey",fn:async tx=>{
    const s=await lockBookingSession(tx,session.tokenHash,session.bindingHash);
    if(s.purpose!=="BOOKING") throw new AppError("SESSION_PURPOSE_MISMATCH","예매 인증이 필요합니다.");
    await requireKakaoBookingIdentity(tx,s);
    const [order]=await tx<{id:string}>(`SELECT id FROM orders WHERE id=$1::uuid AND identity_subject_id=$2::uuid AND payment_mode='MANUAL_TRANSFER' AND deposit_reported_at IS NOT NULL`,[orderId,s.identity_subject_id]);
    if(!order) throw new AppError("NOT_FOUND","주문을 찾을 수 없습니다.");
    if("withdraw" in answer) {
      await tx(`DELETE FROM marketing_order_surveys WHERE order_id=$1::uuid RETURNING order_id`,[orderId]);
      return;
    }
    const rows=await tx<{order_id:string}>(`INSERT INTO marketing_order_surveys(order_id,source_code,detail,consent_version,expires_at)
      SELECT id,$2,$3,$4,$5::timestamptz FROM orders WHERE id=$1::uuid AND identity_subject_id=$6::uuid
        AND payment_mode='MANUAL_TRANSFER' AND deposit_reported_at IS NOT NULL AND status IN ('PENDING','PAID')
        AND clock_timestamp() < $5::timestamptz
      ON CONFLICT(order_id) DO UPDATE SET source_code=EXCLUDED.source_code,detail=EXCLUDED.detail,consent_version=EXCLUDED.consent_version,updated_at=clock_timestamp()
      RETURNING order_id`,[orderId,answer.code,answer.detail,SURVEY_VERSION,MARKETING_RETENTION_END,s.identity_subject_id]);
    if(!rows.length) throw new AppError("INVALID_STATE_TRANSITION","설문에 답변할 수 없는 주문입니다.");
  }});
}
export async function handleOrderSourceSurvey(request:Request,deps:OrderRouteDeps,rawId:string):Promise<Response>{
  const headers={"Cache-Control":"no-store","Referrer-Policy":"no-referrer"};
  try {
    const id=normalizeOrderId(rawId);
    const cookies=request.headers.get("cookie");
    const binding=readCookie(cookies,BINDING_COOKIE);
    if(!isValidBindingValue(binding??undefined)) throw new AppError("BROWSER_BINDING_REQUIRED","브라우저 확인이 필요합니다.");
    const security=deps.security();
    assertCsrf(request.headers,security.appOrigin,security.csrfKeys,binding);
    const token=readCookie(cookies,IDENTITY_SESSION_COOKIE);
    if(!isValidToken(token)) throw new AppError("IDENTITY_SESSION_REQUIRED","카카오 인증이 필요합니다.");
    if(!(request.headers.get("content-type")??"").startsWith("application/json") || Number(request.headers.get("content-length")??0)>2048) throw new AppError("VALIDATION_FAILED","요청 형식이 올바르지 않습니다.");
    const raw=await request.text();
    if(Buffer.byteLength(raw)>2048) throw new AppError("VALIDATION_FAILED","요청 형식이 올바르지 않습니다.");
    let data:unknown; try{data=JSON.parse(raw);}catch{throw new AppError("VALIDATION_FAILED","요청 형식이 올바르지 않습니다.");}
    const answer=parseSurveySubmission(data);
    if(!answer) throw new AppError("VALIDATION_FAILED","답변과 동의 항목을 확인해 주세요.");
    if(!("withdraw" in answer) && (process.env.NAZIR_SURVEY_ENABLED!=="true" || Date.now()>=Date.parse(MARKETING_RETENTION_END))) throw new AppError("INVALID_STATE_TRANSITION","설문이 활성화되지 않았습니다.");
    const tokenHash=sha256Hex(token),bindingHash=sha256Hex(binding!);
    await deps.limitRequest?.(request,tokenHash,bindingHash);
    await writeOrderSourceSurvey(deps.order().tx,id,{tokenHash,bindingHash},answer);
    return new Response(null,{status:204,headers});
  } catch(e) {
    const {status,body}=toErrorResponse(e);
    return Response.json(body,{status,headers:{...headers,...retryAfterHeader(e)}});
  }
}
