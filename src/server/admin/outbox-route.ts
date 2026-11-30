import { AppError } from "../lib/errors";
import { isValidToken } from "../lib/cookies";
import { requireAdminInTx } from "./session-store";
import { type AdminRouteDeps, response, unauthorized, unavailable, failure, token } from "./auth-route";
import { listDeadOutbox } from "./outbox-admin";
export async function handleDeadOutboxRead(request:Request,deps:AdminRouteDeps):Promise<Response>{
  try {
    if(!deps.allowPasswordOnly)return unavailable();
    const t=token(request);if(!isValidToken(t))return unauthorized();
    const params=new URL(request.url).searchParams;
    const invalid=()=>new AppError("VALIDATION_FAILED","조회 조건이 올바르지 않습니다.");
    for(const k of params.keys())if(!["status","limit"].includes(k)||params.getAll(k).length!==1)throw invalid();
    if(params.get("status")!=="DEAD")throw invalid();
    const raw=params.get("limit")??"50";if(!/^\d{1,3}$/.test(raw)||Number(raw)<1||Number(raw)>100)throw invalid();
    const data=await deps.tx(async tx=>await requireAdminInTx(tx,t,"OUTBOX_RETRY",deps.allowPasswordOnly)?{items:await listDeadOutbox(tx,Number(raw))}:null);
    return data?response(data,200):unauthorized();
  }catch(e){return failure(e);}
}
