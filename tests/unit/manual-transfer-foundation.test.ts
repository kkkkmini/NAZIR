import {describe,it,expect,vi} from "vitest";
import {kakaoAuthorizationUrl,exchangeKakaoAccount} from "../../src/server/identity/providers/kakao-account";
import {kakaoSubjectKeyCandidates} from "../../src/server/lib/crypto/kakao-subject-key";
import {subjectKeyCandidates} from "../../src/server/lib/crypto/subject-key";
import {transferWindow,transferPhase,reportAllowed,expiryAllowed} from "../../src/server/booking/manual-transfer-policy";
const config={restApiKey:"test-key",clientSecret:"test-secret",appId:"123",redirectUri:"https://example.test/api/v1/identity-verifications/callback/kakao"};
const state="a".repeat(43);
const query=()=>new URLSearchParams({state,code:"test-code"});
const body=(value:unknown)=>Response.json(value);
describe("Kakao account adapter",()=>{
 it("uses exact callback URI and independent state, no contact scopes",()=>{
 const url=new URL(kakaoAuthorizationUrl(config,state));expect(url.origin).toBe("https://kauth.kakao.com");expect(url.searchParams.get("redirect_uri")).toBe(config.redirectUri);expect(url.searchParams.get("state")).toBe(state);expect(url.searchParams.has("scope")).toBe(false);expect(url.searchParams.has("client_secret")).toBe(false);
 expect(()=>kakaoAuthorizationUrl({...config,redirectUri:config.redirectUri+"?state=x"},state)).toThrow();
 });
 it("validates app and user from token info without storing tokens or inventing verified PII",async()=>{
 const call=vi.fn<typeof fetch>().mockResolvedValueOnce(body({access_token:"token",refresh_token:"refresh"})).mockResolvedValueOnce(body({app_id:123,id:456,expires_in:30}));
 expect(await exchangeKakaoAccount(config,state,query(),call)).toEqual({kind:"ACCOUNT_AUTHENTICATED",provider:"KAKAO",appId:"123",userId:"456"});
 const args=call.mock.calls;expect(args[0][0]).toBe("https://kauth.kakao.com/oauth/token");expect((args[0][1]?.body as URLSearchParams).get("client_secret")).toBe("test-secret");expect(args[1][0]).toBe("https://kapi.kakao.com/v1/user/access_token_info");
 });
 it("refuses invalid state, duplicate codes, wrong app and imprecise identifiers",async()=>{
 const call=vi.fn<typeof fetch>();await expect(exchangeKakaoAccount(config,state,new URLSearchParams({state:"wrong",code:"c"}),call)).rejects.toThrow();expect(call).not.toHaveBeenCalled();
 const dup=query();dup.append("code","second");await expect(exchangeKakaoAccount(config,state,dup,call)).rejects.toThrow();expect(call).not.toHaveBeenCalled();
 for(const info of [{app_id:999,id:456,expires_in:1},{app_id:123,id:Number.MAX_SAFE_INTEGER+1,expires_in:1}]){
 const f=vi.fn<typeof fetch>().mockResolvedValueOnce(body({access_token:"token"})).mockResolvedValueOnce(body(info));await expect(exchangeKakaoAccount(config,state,query(),f)).rejects.toThrow();
 }
 });
 it("handles user cancellation without network",async()=>{const call=vi.fn<typeof fetch>();expect(await exchangeKakaoAccount(config,state,new URLSearchParams({state,error:"access_denied"}),call)).toEqual({kind:"CANCELED"});expect(call).not.toHaveBeenCalled();});
 it("uses distinct app and DI namespaces and supports rotation",()=>{
 const ring={name:"test",currentVersion:"v2",keys:new Map([["v1",Buffer.alloc(32,1)],["v2",Buffer.alloc(32,2)]])};
 const a=kakaoSubjectKeyCandidates(ring,"123","456");expect(a[0].version).toBe(2);expect(a).toHaveLength(2);expect(a[0].hash).not.toBe(kakaoSubjectKeyCandidates(ring,"124","456")[0].hash);expect(a[0].hash).not.toBe(subjectKeyCandidates(ring,"123:456")[0].hash);
 });
});
describe("transfer deadline and protection",()=>{
 const start=1_800_000_000_000;const window=transferWindow(start);
 const phase=(elapsed:number,reportedAtMs:number|null=null,closed=false)=>transferPhase({...window,dbNowMs:start+elapsed,reportedAtMs,closed});
 it("uses exact immutable 10/20-minute boundaries",()=>{expect(window.depositDueAtMs-start).toBe(600000);expect(window.holdExpiresAtMs-start).toBe(1200000);expect(phase(599999)).toBe("DEPOSIT_OPEN");expect(phase(600000)).toBe("REPORT_ONLY");expect(phase(1199999)).toBe("REPORT_ONLY");expect(phase(1200000)).toBe("RELEASE_DUE");expect(expiryAllowed(phase(1200000))).toBe(true);expect(reportAllowed(phase(1200000))).toBe(false);});
 it("protects timely reports indefinitely, never resurrects closed orders",()=>{expect(phase(3600000,start+1199999)).toBe("REPORTED");expect(expiryAllowed(phase(3600000,start+1199999))).toBe(false);expect(phase(3600000,start+1199999,true)).toBe("CLOSED");expect(reportAllowed("CLOSED")).toBe(false);expect(()=>phase(3600000,start+1200000)).toThrow();});
});
