import "server-only";
import {manualTransferDevEnabled} from "../booking/manual-transfer-customer";
import {getSecurityConfig} from "./app-deps";
import {prismaTx,startAppDeps} from "./start-app-deps";
import {loadKeyring} from "../lib/secrets";
import {loadKakaoAccountConfig} from "./kakao-config";
import type {KakaoFlowDeps} from "./kakao-flow";
export const kakaoAppDeps:KakaoFlowDeps={
 enabled:()=>manualTransferDevEnabled(process.env),
 security:getSecurityConfig,rateLimit:startAppDeps.rateLimit,tx:prismaTx,
 subjectKeys:()=>loadKeyring(process.env,"NAZIR_SUBJECT_HMAC"),
 config:()=>loadKakaoAccountConfig(process.env)
};
