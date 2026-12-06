import {AppError} from "../lib/errors";
import {isValidToken} from "../lib/cookies";
import {type AdminRouteDeps,csrf,token,response,unauthorized,unavailable,failure,limitedText} from "./auth-route";
import {controlAdminAccount,type AccountControlLimit} from "./account-control";
export async function handleAccountControl(request:Request,deps:AdminRouteDeps & AccountControlLimit,id:string):Promise<Response>{
 try{
  if(!deps.allowPasswordOnly||!deps.mfaKey)return unavailable();
  csrf(request,deps);
  const session=token(request);if(!isValidToken(session))return unauthorized();
  if((request.headers.get("content-type")??"").split(";")[0].trim().toLowerCase()!=="application/json")throw new AppError("VALIDATION_FAILED","요청 형식이 올바르지 않습니다.");
  let raw:unknown;try{raw=JSON.parse(await limitedText(request));}catch{throw new AppError("VALIDATION_FAILED","요청 형식이 올바르지 않습니다.");}
  const result=await controlAdminAccount(deps,session,id,raw);
  return result?response(result,200):unauthorized();
 }catch(e){return failure(e);}
}
