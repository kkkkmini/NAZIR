import {AppError} from "../lib/errors";
import {isValidToken} from "../lib/cookies";
import {type AdminReadDeps} from "./read-route";
import {csrf,token,response,unauthorized,unavailable,failure,limitedText} from "./auth-route";
import {revealOrderPii} from "./pii-reveal";
export async function handlePiiReveal(request:Request,deps:AdminReadDeps,id:string):Promise<Response>{
 try{
  if(!deps.allowPasswordOnly||!deps.mfaKey)return unavailable();
  csrf(request,deps);
  const session=token(request);if(!isValidToken(session))return unauthorized();
  if((request.headers.get("content-type")??"").split(";")[0].trim().toLowerCase()!=="application/json")throw new AppError("VALIDATION_FAILED","요청 형식이 올바르지 않습니다.");
  let body:unknown;try{body=JSON.parse(await limitedText(request));}catch{throw new AppError("VALIDATION_FAILED","요청 형식이 올바르지 않습니다.");}
  const result=await revealOrderPii(deps,session,id,body,deps.piiKeys);
  return result?response(result,200,undefined,{"Referrer-Policy":"no-referrer","Pragma":"no-cache"}):unauthorized();
 }catch(e){return failure(e);}
}
