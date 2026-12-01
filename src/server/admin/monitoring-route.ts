import {AppError} from "../lib/errors";
import {isValidToken} from "../lib/cookies";
import {requireAdminInTx} from "./session-store";
import {type AdminRouteDeps,response,unauthorized,unavailable,failure,token} from "./auth-route";
import {readMonitoring} from "./monitoring-read";
export async function handleMonitoringRead(request:Request,deps:AdminRouteDeps){
 try{
  if(!deps.allowPasswordOnly||!deps.mfaKey)return unavailable();
  const t=token(request);if(!isValidToken(t))return unauthorized();
  const params=new URL(request.url).searchParams;
  const raw=params.get("limit")??"50";
  if([...params.keys()].some(k=>k!=="limit")||params.getAll("limit").length>1||!/^\d{1,3}$/.test(raw)||Number(raw)<1||Number(raw)>100)throw new AppError("VALIDATION_FAILED","조회 범위가 올바르지 않습니다.");
  const data=await deps.tx(async tx=>await requireAdminInTx(tx,t,"READ",deps.allowPasswordOnly,true)?readMonitoring(tx,Number(raw)):null);
  return data?response(data,200):unauthorized();
 }catch(e){return failure(e);}
}
