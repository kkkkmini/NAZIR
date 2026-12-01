import {AppError} from "../lib/errors";
import {isValidToken} from "../lib/cookies";
import {adminCookie} from "./credentials";
import {type AdminRouteDeps,csrf,token,limitedText,response,failure,unauthorized,unavailable} from "./auth-route";
import {beginMfaEnrollment,finishMfaEnrollment} from "./mfa-enrollment";
/** Self-enrollment / rotation only; not an MFA reset or bypass. */
export async function handleMfaEnrollment(request:Request,deps:AdminRouteDeps,mode:"begin"|"finish"):Promise<Response>{
  const invalid=()=>new AppError("VALIDATION_FAILED","MFA 등록 요청 형식이 올바르지 않습니다.");
  try{
    if(!deps.allowPasswordOnly||!deps.mfaKey)return unavailable();
    csrf(request,deps);
    const session=token(request);if(!isValidToken(session))return unauthorized();
    if((request.headers.get("content-type")??"").split(";")[0].trim().toLowerCase()!=="application/json")throw invalid();
    let raw:unknown;try{raw=JSON.parse(await limitedText(request));}catch{throw invalid();}
    const allowed=mode==="begin"?["password"]:["password","challenge","newCode","currentCode"];
    if(!raw||typeof raw!=="object"||Array.isArray(raw)||Object.keys(raw).some(k=>!allowed.includes(k)))throw invalid();
    const {password,challenge,newCode,currentCode}=raw as Record<string,unknown>;
    if(typeof password!=="string"||password.length===0||Buffer.byteLength(password,"utf8")>1024)throw invalid();
    if(mode==="begin"){
      const result=await beginMfaEnrollment(deps,session,password);
      return result?response(result,200,undefined,{"Referrer-Policy":"no-referrer"}):unauthorized();
    }
    if(typeof challenge!=="string"||challenge.length>128||typeof newCode!=="string"||!/^\d{6}$/.test(newCode)||
       currentCode!==undefined&&(typeof currentCode!=="string"||!/^\d{6}$/.test(currentCode)))throw invalid();
    const ok=await finishMfaEnrollment(deps,session,{password,challenge,newCode,currentCode:currentCode as string|undefined});
    return ok?response({enrolled:true,reauthenticationRequired:true},200,adminCookie("",0),{"Referrer-Policy":"no-referrer"}):unauthorized();
  }catch(e){return failure(e);}
}
