import "server-only";
import {manualTransferDevEnabled} from "../booking/manual-transfer-customer";
import {getSecurityConfig} from "./app-deps";
import {prismaTx,startAppDeps} from "./start-app-deps";
import {loadKeyring} from "../lib/secrets";
import type {KakaoFlowDeps} from "./kakao-flow";
export const kakaoAppDeps:KakaoFlowDeps={
 enabled:()=>manualTransferDevEnabled(process.env),
 security:getSecurityConfig,rateLimit:startAppDeps.rateLimit,tx:prismaTx,
 subjectKeys:()=>loadKeyring(process.env,"NAZIR_SUBJECT_HMAC"),
 config:()=>({appId:process.env.KAKAO_APP_ID??"",restApiKey:process.env.KAKAO_REST_API_KEY??"",clientSecret:process.env.KAKAO_CLIENT_SECRET??"",redirectUri:process.env.KAKAO_REDIRECT_URI??""})
};
