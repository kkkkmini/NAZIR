import { AppError } from "../lib/errors";
import { isValidToken } from "../lib/cookies";
import { requireAdminInTx } from "./session-store";
import { csrf,failure,limitedText,response,token,unauthorized,unavailable } from "./auth-route";
import type { TransferAdminDeps } from "./manual-transfer-route";
import { changeFieldSeats,parseFieldInput,readFieldSeat } from "./field-seats";

/** Exact isolated manual-transfer environment; no production activation. Existing SUPER_ADMIN seat-release
 * capability is required; field-only scanners cannot grant seats or attest funds. */
export async function handleFieldSeats(request:Request,deps:TransferAdminDeps){
 try{
  if(!deps.enabled()||!deps.allowPasswordOnly)return unavailable();
  const session=token(request);if(!isValidToken(session))return unauthorized();
  if(request.method==="GET"){
   const q=new URL(request.url).searchParams;
   if([...q.keys()].some(k=>k!=="sessionId"&&k!=="seatId")||q.getAll("sessionId").length!==1||q.getAll("seatId").length!==1)throw new AppError("VALIDATION_FAILED","조회 조건을 확인하세요.");
   const result=await deps.tx(async tx=>{
    const admin=await requireAdminInTx(tx,session,"SEAT_UNBLOCK",deps.allowPasswordOnly);
    if(!admin)return null;
    const detail=await readFieldSeat(tx,deps.piiKeys(),q.get("sessionId")!,q.get("seatId")!);
    await tx(`INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id) VALUES($1::uuid,'FIELD_DETAIL_READ','SESSION_SEAT',$2::uuid) RETURNING id`,[admin.id,q.get("seatId")]);
    return detail;
   });
   return result===null?unauthorized():response(result,200);
  }
  if(request.method!=="POST")return unavailable();
  csrf(request,deps);
  let raw:unknown;try{raw=JSON.parse(await limitedText(request));}catch{throw new AppError("VALIDATION_FAILED","요청을 확인하세요.");}
  const input=parseFieldInput(raw);
  const result=await deps.tx(async tx=>{
   const admin=await requireAdminInTx(tx,session,"SEAT_UNBLOCK",deps.allowPasswordOnly);
   if(!admin)return null;
   if(input.action==="WALK_IN"&&!await requireAdminInTx(tx,session,"BANK_RECEIPT_APPROVE",deps.allowPasswordOnly,true))return null;
   return changeFieldSeats(tx,admin.id,deps.piiKeys(),input);
  });
  return result===null?unauthorized():response(result,200);
 }catch(e){return failure(e);}
}
