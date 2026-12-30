import {stagingQaAllowed} from "../config/manual-transfer-preview";
import {randomBytes} from "node:crypto";
import type {SqlExecutor,TxRunner} from "../db/sql";
import {AppError,toErrorResponse,retryAfterHeader} from "../lib/errors";
import {sha256Hex} from "../lib/crypto/hmac";
import {BINDING_COOKIE,isValidToken,readCookie} from "../lib/cookies";
import {assertCsrf} from "../lib/csrf";
import type {Keyring,SecurityConfig} from "../lib/secrets";
import {resolveClientIp,type ClientIpSource} from "../rate-limit/client-ip";
import type {RateLimiter} from "../rate-limit/service";
import {kakaoAuthorizationUrl,exchangeKakaoAccount,type KakaoAccountConfig} from "./providers/kakao-account";
import {resolveKakaoSubjectInTx} from "./subjects";
export type KakaoPurpose="BOOKING"|"LOOKUP";
export interface KakaoFlowDeps{
 enabled:()=>boolean;config:()=>KakaoAccountConfig;security:()=>SecurityConfig;
 rateLimit:()=>{limiter:RateLimiter;ipSource:ClientIpSource};tx:TxRunner;subjectKeys:()=>Keyring;
 fetcher?:typeof fetch;random?:(n:number)=>Buffer;
}
const denied=()=>new AppError("PROVIDER_UNAVAILABLE","카카오 인증을 사용할 수 없습니다.");
const invalid=()=>new AppError("VALIDATION_FAILED","요청 형식이 올바르지 않습니다.");
const STATE=/^[A-Za-z0-9_-]{43}$/;
function checkedConfig(deps:KakaoFlowDeps,origin:string){
 const c=deps.config();
 if(c.redirectUri!==new URL("/api/v1/identity-verifications/callback/kakao",origin).toString())throw denied();
 return c;
}
function json(body:unknown,status:number,extra:Record<string,string>={}){return Response.json(body,{status,headers:{"Cache-Control":"no-store",...extra}});}
function failure(e:unknown){const {status,body}=toErrorResponse(e);return json(body,status,retryAfterHeader(e));}
export async function beginKakaoAttempt(tx:SqlExecutor,bindingHash:string,purpose:KakaoPurpose,stateHash:string){
 await tx("SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended($1,0))",[`identity_start:${bindingHash}:${purpose}`]);
 // Serialize with the existing start path; a superseded callback can never finish.
 await tx("UPDATE identity_verifications SET status='EXPIRED',failure_code='SUPERSEDED',provider_context_encrypted=NULL,updated_at=now() WHERE browser_binding_hash=$1 AND purpose=$2 AND status='PENDING'",[bindingHash,purpose]);
 const [v]=await tx<{id:string;expires_at:Date}>(`INSERT INTO identity_verifications(purpose,provider,browser_binding_hash,state_nonce_hash,status,expires_at) VALUES($1,'KAKAO',$2,$3,'PENDING',now()+interval '10 minutes') RETURNING id,expires_at`,[purpose,bindingHash,stateHash]);
 return v;
}
export async function handleKakaoStart(request:Request,deps:KakaoFlowDeps):Promise<Response>{
 try{
 if(!deps.enabled())throw denied();
 const security=deps.security(),config=checkedConfig(deps,security.appOrigin);
 const binding=readCookie(request.headers.get("cookie"),BINDING_COOKIE);if(!isValidToken(binding))throw new AppError("BROWSER_BINDING_REQUIRED","브라우저 확인이 필요합니다.");
 assertCsrf(request.headers,security.appOrigin,security.csrfKeys,binding);
 if(!(request.headers.get("content-type")??"").toLowerCase().startsWith("application/json"))throw invalid();
 const raw=await request.text();if(raw.length>1024)throw invalid();
 let body:unknown;try{body=JSON.parse(raw);}catch{throw invalid();}
 if(!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).join(",")!=="purpose"||!("purpose" in body)||(body.purpose!=="BOOKING"&&body.purpose!=="LOOKUP"))throw invalid();
 const purpose=body.purpose;
 let rl,ip;try{rl=deps.rateLimit();ip=resolveClientIp(request.headers,rl.ipSource);}catch{throw new AppError("RATE_LIMIT_UNAVAILABLE","잠시 후 다시 시도해 주세요.");}
 await rl.limiter.enforce("identity.start.ip",[["ip",ip]]);await rl.limiter.enforce("identity.start.binding",[["binding",binding]]);
 const state=(deps.random??randomBytes)(32).toString("base64url");
 const url=stagingQaAllowed(process.env)
   ? (()=>{const u=new URL(config.redirectUri);u.searchParams.set("state",state);u.searchParams.set("code","synthetic-staging");return u.toString();})()
   : kakaoAuthorizationUrl(config,state);
 const row=await deps.tx(tx=>beginKakaoAttempt(tx,sha256Hex(binding),purpose,sha256Hex(state)));
 return json({verificationId:row.id,purpose,expiresAt:row.expires_at.toISOString(),launch:{type:"redirect",url}},200);
 }catch(e){return failure(e);}
}
function redirect(origin:string,vid:string|null){
 const url=new URL("/identity/complete",origin);if(vid)url.searchParams.set("vid",vid);
 return new Response(null,{status:303,headers:{Location:url.toString(),"Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});
}
export async function claimKakaoCallback(tx:SqlExecutor,stateHash:string,bindingHash:string){
 // Single winning exchange; never retry an ambiguous or already-exchanged authorization code.
 const [row]=await tx<{id:string}>(`UPDATE identity_verifications SET kakao_callback_claimed_at=clock_timestamp(),updated_at=clock_timestamp()
 WHERE provider='KAKAO' AND state_nonce_hash=$1 AND browser_binding_hash=$2 AND status='PENDING'
 AND kakao_callback_claimed_at IS NULL AND expires_at>clock_timestamp() RETURNING id`,[stateHash,bindingHash]);
 return row??null;
}
export async function handleKakaoCallback(request:Request,deps:KakaoFlowDeps):Promise<Response>{
 let origin:string;try{origin=deps.security().appOrigin;}catch{return new Response(null,{status:503,headers:{"Cache-Control":"no-store"}});}
 if(!deps.enabled())return redirect(origin,null);
 const query=new URL(request.url).searchParams,state=query.get("state"),binding=readCookie(request.headers.get("cookie"),BINDING_COOKIE);
 if(!state||!STATE.test(state)||query.getAll("state").length!==1||!isValidToken(binding))return redirect(origin,null);
 let config;try{config=checkedConfig(deps,origin);}catch{return redirect(origin,null);}
 let claimed:{id:string}|null=null;
 try{
 claimed=await deps.tx(tx=>claimKakaoCallback(tx,sha256Hex(state),sha256Hex(binding)));
 if(!claimed){
 const [processed]=await deps.tx(tx=>tx<{id:string}>(`SELECT id FROM identity_verifications WHERE provider='KAKAO' AND state_nonce_hash=$1 AND browser_binding_hash=$2 AND status IN ('VERIFIED','CONSUMED','FAILED','EXPIRED')`,[sha256Hex(state),sha256Hex(binding)]));
 return redirect(origin,processed?.id??null);
 }
 const outcome=stagingQaAllowed(process.env)
   ? (query.getAll("code").length===1&&query.get("code")==="synthetic-staging"
     ? {kind:"ACCOUNT_AUTHENTICATED" as const,provider:"KAKAO" as const,appId:"999999999",userId:(BigInt("0x"+sha256Hex(binding).slice(0,15))+BigInt(1)).toString()}
     : (()=>{throw denied();})())
   : await exchangeKakaoAccount(config,state,query,deps.fetcher);
 const id=claimed.id;
 await deps.tx(async tx=>{
 const [row]=await tx<{id:string;valid:boolean}>(`SELECT id,(expires_at>clock_timestamp()) AS valid FROM identity_verifications WHERE id=$1::uuid AND provider='KAKAO' AND status='PENDING' AND kakao_callback_claimed_at IS NOT NULL FOR UPDATE`,[id]);
 if(!row)return;
 if(!row.valid||outcome.kind==="CANCELED"){
 await tx("UPDATE identity_verifications SET status=$2,failure_code=$3,updated_at=clock_timestamp() WHERE id=$1::uuid",[id,row.valid?"FAILED":"EXPIRED",row.valid?"USER_CANCELED":"EXPIRED_BEFORE_CALLBACK"]);return;
 }
 const subject=await resolveKakaoSubjectInTx(tx,deps.subjectKeys(),outcome.appId,outcome.userId);
 const updated=await tx(`UPDATE identity_verifications SET status='VERIFIED',identity_subject_id=$2::uuid,verified_at=clock_timestamp(),claim_expires_at=clock_timestamp()+interval '5 minutes',updated_at=clock_timestamp() WHERE id=$1::uuid AND status='PENDING' RETURNING id`,[id,subject.id]);
 if(updated.length!==1)throw new Error("kakao callback state lost");
 });
 return redirect(origin,id);
 }catch{
 // Fail closed: code may have been consumed. Start a fresh authorization, never replay it.
 if(claimed){const id=claimed.id;await deps.tx(tx=>tx("UPDATE identity_verifications SET status='FAILED',failure_code='KAKAO_CALLBACK_FAILED',updated_at=clock_timestamp() WHERE id=$1::uuid AND status='PENDING'",[id])).catch(()=>{});}
 return redirect(origin,claimed?.id??null);
 }
}
