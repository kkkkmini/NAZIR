import { isValidToken } from "../lib/cookies";
import { AppError } from "../lib/errors";
import { requireAdminInTx } from "./session-store";
import { type AdminRouteDeps, response, unauthorized, unavailable, failure, token, csrf, limitedText } from "./auth-route";
import { movePaidSeat, parseSeatMove } from "./seat-move";
export async function handleSeatMove(request:Request,deps:AdminRouteDeps,orderId:string):Promise<Response>{
  try {
    if(!deps.allowPasswordOnly)return unavailable();
    csrf(request,deps);
    const t=token(request);if(!isValidToken(t))return unauthorized();
    let raw:unknown;
    try {raw=JSON.parse(await limitedText(request));}catch{throw new AppError("VALIDATION_FAILED","요청 형식이 올바르지 않습니다.");}
    const input=parseSeatMove(raw);
    const result=await deps.tx(async tx=>{
      const admin=await requireAdminInTx(tx,t,"SEAT_BLOCK",deps.allowPasswordOnly);
      return admin?movePaidSeat(tx,orderId,input,admin.id):null;
    });
    return result?response(result,200):unauthorized();
  }catch(e){return failure(e);}
}
