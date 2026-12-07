/** Account authentication, NOT verified personal identity. Server-only use; never persist OAuth tokens. */
import { ProviderRejectedError, ProviderUnavailableError } from "./types";

export interface KakaoAccountConfig {
  restApiKey: string;
  clientSecret: string;
  appId: string;
  redirectUri: string;
}
export interface KakaoAccount {
  kind: "ACCOUNT_AUTHENTICATED";
  provider: "KAKAO";
  appId: string;
  userId: string;
}
const STATE = /^[A-Za-z0-9_-]{43}$/;
const ID = /^[1-9][0-9]{0,19}$/;
function reject(reason:string): never {throw new ProviderRejectedError(reason);}
function canonicalId(value:unknown):string {
  // Kakao IDs are numeric. Reject imprecise JSON numbers instead of silently merging accounts.
  if(typeof value==="number"&&Number.isSafeInteger(value)&&value>0)return String(value);
  if(typeof value==="string"&&ID.test(value))return value;
  return reject("invalid_account_id");
}
function validate(config:KakaoAccountConfig):void{
  if(!config.restApiKey||!config.clientSecret||!ID.test(config.appId))reject("bad_kakao_config");
  let u:URL;try{u=new URL(config.redirectUri);}catch{return reject("bad_redirect");}
  if(u.protocol!=="https:"||u.username||u.password||u.search||u.hash||u.pathname!=="/api/v1/identity-verifications/callback/kakao")reject("bad_redirect");
}
export function kakaoAuthorizationUrl(config:KakaoAccountConfig,state:string):string{
  validate(config);if(!STATE.test(state))return reject("invalid_state");
  const url=new URL("https://kauth.kakao.com/oauth/authorize");
  url.search=new URLSearchParams({response_type:"code",client_id:config.restApiKey,redirect_uri:config.redirectUri,state}).toString();
  return url.toString();
}
async function json(fetcher:typeof fetch,url:string,init:RequestInit):Promise<Record<string,unknown>>{
  let response:Response;try{response=await fetcher(url,{...init,cache:"no-store",redirect:"error",signal:AbortSignal.timeout(10000)});}catch{throw new ProviderUnavailableError("kakao_network");}
  if(response.status===429||response.status>=500)throw new ProviderUnavailableError("kakao_unavailable");
  if(!response.ok)return reject("kakao_rejected");
  let body:unknown;try{body=await response.json();}catch{return reject("invalid_response");}
  if(!body||typeof body!=="object"||Array.isArray(body))return reject("invalid_response");
  return body as Record<string,unknown>;
}
/** Caller must atomically claim the pending browser-bound state before exchanging the one-use code. */
export async function exchangeKakaoAccount(config:KakaoAccountConfig,expectedState:string,query:URLSearchParams,fetcher:typeof fetch=fetch):Promise<KakaoAccount|{kind:"CANCELED"}>{
  validate(config);
  if(!STATE.test(expectedState)||query.getAll("state").length!==1||query.get("state")!==expectedState)return reject("state_mismatch");
  if(query.has("error")){
    if(query.getAll("error").length===1&&query.get("error")==="access_denied"&&!query.has("code"))return {kind:"CANCELED"};
    return reject("oauth_error");
  }
  const code=query.get("code");
  if(query.getAll("code").length!==1||!code||code.length>2048||/\s/.test(code))return reject("invalid_code");
  const token=await json(fetcher,"https://kauth.kakao.com/oauth/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded;charset=utf-8"},body:new URLSearchParams({grant_type:"authorization_code",client_id:config.restApiKey,client_secret:config.clientSecret,redirect_uri:config.redirectUri,code})});
  if(typeof token.access_token!=="string"||!token.access_token||/\s/.test(token.access_token)||token.access_token.length>4096)return reject("invalid_token");
  // Token info contains the app ID and user ID, without requesting profile or contact scopes.
  const info=await json(fetcher,"https://kapi.kakao.com/v1/user/access_token_info",{method:"GET",headers:{Authorization:"Bearer "+token.access_token}});
  if(canonicalId(info.app_id)!==config.appId)return reject("app_mismatch");
  if(typeof info.expires_in!=="number"||!Number.isFinite(info.expires_in)||info.expires_in<=0)return reject("expired_token");
  return {kind:"ACCOUNT_AUTHENTICATED",provider:"KAKAO",appId:config.appId,userId:canonicalId(info.id)};
}
