import {describe,it,expect,vi} from "vitest";
import {createHmac} from "node:crypto";
import {smsConfig,type SmsConfig} from "../../src/server/sms/config";
import {authHeader,messageFor,normalizePhone,sendMessages} from "../../src/server/sms/provider";
const base = {NAZIR_SMS_ENABLED:"true",NAZIR_SMS_MODE:"mock",NAZIR_SMS_START_AT:"2026-12-20T00:00:00+09:00",VERCEL_ENV:"preview",VERCEL_GIT_COMMIT_REF:"feature/phase2-sms",NAZIR_RUNTIME_ENV:"test",NAZIR_MANUAL_TRANSFER_DEV_ENABLED:"true",PAYMENT_PROVIDER:"manual_transfer",IDENTITY_PROVIDER:"kakao",DATABASE_URL:"postgresql://nazir_transfer_runtime:dummy@ep-wispy-sky-biuik48v.c-5.ap-southeast-1.aws.neon.tech/nazir_manual_transfer_test"};
const config:SmsConfig={mode:"live",since:"2026-12-20T00:00:00+09:00",from:"01012345678",dailyLimit:50,apiKey:"test_key_123",apiSecret:"test-secret"};
const messages=[{id:"a",to:"01011112222",text:"안내",type:"SMS" as const},{id:"b",to:"01033334444",text:"안내",type:"SMS" as const}];
describe("SMS delivery",()=>{
 it("only permits mock on the exact isolated Preview database",()=>{
  expect(smsConfig(base)?.mode).toBe("mock");
  for(const patch of [{NAZIR_SMS_ENABLED:"false"},{VERCEL_ENV:"production"},{VERCEL_GIT_COMMIT_REF:"main"},{DATABASE_URL:"postgresql://nazir_transfer_runtime:dummy@localhost/nazir_production"},{NAZIR_SMS_DAILY_LIMIT:"501"},{NAZIR_SMS_START_AT:"bad"},{NAZIR_SMS_MODE:"live"}])expect(smsConfig({...base,...patch})).toBeNull();
 });
 it("requires explicit provider-retention approval and exact live environment",()=>{
  const env={...base,VERCEL_ENV:"production",VERCEL_GIT_COMMIT_REF:"release/phase1",NAZIR_RUNTIME_ENV:"production",NAZIR_MANUAL_TRANSFER_DEV_ENABLED:"false",NAZIR_PROTECTED_PHASE1_QA:"true",NAZIR_APP_ORIGIN:"https://nazirticket.com",NAZIR_ADMIN_APP_ORIGIN:"https://admin.nazirticket.com",DATABASE_URL:"postgresql://nazir_runtime:dummy@ep-summer-violet-bi1oir4c.c-5.ap-southeast-1.aws.neon.tech/nazir_production",NAZIR_SMS_MODE:"live",SOLAPI_API_KEY:"test_key_123",SOLAPI_API_SECRET:"test-secret",SOLAPI_SENDER_NUMBER:"010-1234-5678"};
  expect(smsConfig(env)).toBeNull();
  expect(smsConfig({...env,NAZIR_SMS_PROVIDER_RETENTION_APPROVED:"true"})?.mode).toBe("live");
 });
 it("formats KST, fixed authenticated link and domestic mobile only",()=>{
  expect(normalizePhone("010-1234-5678")).toBe("01012345678");
  expect(normalizePhone("+821012345678")).toBeNull();
  const text=messageFor("CONFIRMED",new Date("2027-02-12T10:30:00Z"));
  expect(text.text).toContain("02/12 19:30");expect(text.text).toContain("https://nazirticket.com/orders");
  expect(messageFor("REFUNDED",new Date("2027-02-12T10:30:00Z")).text).toContain("환불 처리 완료");
 });
 it("uses documented signature",()=>{
  const date="2026-12-20T00:00:00.000Z",salt="1234567890123456";
  const sig=createHmac("sha256","secret").update(date+salt).digest("hex");
  expect(authHeader("key","secret",date,salt)).toBe(`HMAC-SHA256 apiKey=key, date=${date}, salt=${salt}, signature=${sig}`);
 });
 it("never calls external API in mock mode",async()=>{
  const request=vi.fn<typeof fetch>();
  expect((await sendMessages({...config,mode:"mock"},messages,request)).get("a")?.status).toBe("MOCKED");expect(request).not.toHaveBeenCalled();
 });
 it("maps individual responses by correlation ID and keeps accepted distinct from delivered",async()=>{
  const request=vi.fn<typeof fetch>().mockResolvedValue(Response.json({groupInfo:{groupId:"G4V_test"},messageList:[{messageId:"M1",statusCode:"2000",customFields:{nazirId:"a"}},{statusCode:"1010",customFields:{nazirId:"b"}}]}));
  const result=await sendMessages(config,messages,request);
  expect(result.get("a")).toMatchObject({status:"ACCEPTED",messageId:"M1"});
  expect(result.get("b")).toMatchObject({status:"FAILED",failure:"1010"});
  const payload=JSON.parse(String(request.mock.calls[0][1]?.body));
  expect(payload.messages[0]).toMatchObject({from:config.from,to:messages[0].to,customFields:{nazirId:"a"}});
 });
 it("does not retry unknown network or incomplete receipts",async()=>{
  const request=vi.fn<typeof fetch>().mockRejectedValue(new Error("private provider data"));
  expect((await sendMessages(config,messages,request)).get("a")).toEqual({status:"UNKNOWN",failure:"PROVIDER_UNCERTAIN"});
  expect(request).toHaveBeenCalledTimes(1);
  request.mockResolvedValue(Response.json({messageList:[]}));
  expect((await sendMessages(config,messages,request)).get("a")?.status).toBe("UNKNOWN");
 });
});
