import { describe,expect,it,vi } from "vitest";
import { generateKeyPairSync,createVerify } from "node:crypto";
import { GoogleServiceAuth } from "../../../src/server/outbox/google-service-auth";
const {privateKey,publicKey}=generateKeyPairSync("rsa",{modulusLength:2048});
const config={clientEmail:"test@nazir-test.iam.gserviceaccount.com",privateKey:privateKey.export({type:"pkcs8",format:"pem"}).toString(),timeoutMs:1000};
const response=()=>new Response(JSON.stringify({access_token:"test-access",token_type:"Bearer",expires_in:3600}));
describe("Google account auth pilot",()=>{
  it("signs a Sheets assertion and coalesces refreshes",async()=>{
    const request=vi.fn<typeof fetch>(async()=>response());
    const auth=new GoogleServiceAuth(config,request,()=>1700000000000);
    expect(await Promise.all([auth.getToken(),auth.getToken(),auth.getToken()])).toEqual(["test-access","test-access","test-access"]);
    expect(await auth.getToken()).toBe("test-access");expect(request).toHaveBeenCalledTimes(1);
    const body=request.mock.calls[0][1]?.body as URLSearchParams;
    const [header,payload,signature]=body.get("assertion")!.split(".");
    expect(JSON.parse(Buffer.from(payload,"base64url").toString())).toMatchObject({iss:config.clientEmail,aud:"https://oauth2.googleapis.com/token",scope:"https://www.googleapis.com/auth/spreadsheets",iat:1700000000,exp:1700003600});
    expect(createVerify("RSA-SHA256").update(header+"."+payload).verify(publicKey,Buffer.from(signature,"base64url"))).toBe(true);
  });
  it("refreshes before expiration",async()=>{
    let time=1700000000000;
    const request=vi.fn<typeof fetch>(async()=>response());
    const auth=new GoogleServiceAuth(config,request,()=>time);
    await auth.getToken();time+=3541000;await auth.getToken();expect(request).toHaveBeenCalledTimes(2);
  });
  it("sanitizes failures and recovers",async()=>{
    const request=vi.fn<typeof fetch>().mockResolvedValueOnce(new Response("secret",{status:401})).mockImplementation(async()=>response());
    const auth=new GoogleServiceAuth(config,request);
    await expect(auth.getToken()).rejects.toThrow("GOOGLE_TOKEN_REQUEST_FAILED");
    expect(await auth.getToken()).toBe("test-access");
  });
  it("rejects bad key or token",async()=>{
    expect(()=>new GoogleServiceAuth({...config,privateKey:"private"})).toThrow("GOOGLE_AUTH_CONFIG_INVALID");
    const auth=new GoogleServiceAuth(config,async()=>new Response(JSON.stringify({access_token:"bad\nheader",token_type:"Bearer",expires_in:3600})));
    await expect(auth.getToken()).rejects.toThrow("GOOGLE_TOKEN_RESPONSE_INVALID");
  });
});
