import {describe,it,expect} from "vitest";
import {generateTotpSecret,totpAtCounter,verifyTotp} from "../../../src/server/admin/totp";
const secret=Buffer.from("12345678901234567890");
describe("RFC6238 TOTP primitive",()=>{
 it.each([[59,"287082"],[1111111109,"081804"],[1111111111,"050471"],[1234567890,"005924"],[2000000000,"279037"],[20000000000,"353130"]])("matches reference vector %s",(s,code)=>{expect(totpAtCounter(secret,Math.floor(Number(s)/30))).toBe(code);});
 it("rejects replay, malformed code and stale counters",()=>{const code=totpAtCounter(secret,10);expect(verifyTotp(secret,code,300000,null)).toBe(10);expect(verifyTotp(secret,code,300000,10)).toBeNull();expect(verifyTotp(secret,code,390000,null)).toBeNull();expect(verifyTotp(secret,"12345",300000,null)).toBeNull();});
 it("generates 160 bit secrets",()=>{expect(generateTotpSecret()).toHaveLength(20);});
});
