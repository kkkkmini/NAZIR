import { expect, it } from "vitest";
import { loadKakaoAccountConfig } from "../../src/server/identity/kakao-config";
const env = { KAKAO_APP_ID:"123", KAKAO_REDIRECT_URI:"https://example.com/api/v1/identity-verifications/callback/kakao", KAKAO_REST_API_KEY:"preview-rest", KAKAO_CLIENT_SECRET:"preview-secret", KAKAO_REST_API_KEY_PRODUCTION:"prod-rest", KAKAO_CLIENT_SECRET_PRODUCTION:"prod-secret" };
it("uses the separately named production credentials",()=>{
 expect(loadKakaoAccountConfig({...env,VERCEL_ENV:"production"})).toMatchObject({restApiKey:"prod-rest",clientSecret:"prod-secret"});
 expect(loadKakaoAccountConfig({...env,NAZIR_RUNTIME_ENV:"production"})).toMatchObject({restApiKey:"prod-rest",clientSecret:"prod-secret"});
});
it("never falls back to preview credentials in production",()=>{
 expect(loadKakaoAccountConfig({...env,VERCEL_ENV:"production",KAKAO_REST_API_KEY_PRODUCTION:undefined,KAKAO_CLIENT_SECRET_PRODUCTION:undefined})).toMatchObject({restApiKey:"",clientSecret:""});
});
it("keeps existing preview credential names",()=>{
 expect(loadKakaoAccountConfig({...env,VERCEL_ENV:"preview",NAZIR_RUNTIME_ENV:"test"})).toMatchObject({restApiKey:"preview-rest",clientSecret:"preview-secret"});
});
