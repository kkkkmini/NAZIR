import {describe,it,expect} from "vitest";
import {parseManagedAccount} from "../../../src/server/admin/managed-accounts";
import {eligibleEmailAccount,MANAGED_EMAIL_PASSWORD,type PreviewEmailOtpConfig} from "../../../src/server/admin/preview-email-otp";
const input={id:null,name:"운영자",email:"NEW@example.com",phone:"01012345678",role:"STAFF",active:true};
describe("managed accounts",()=>{
 it("normalizes allowed fields and rejects malformed input",()=>{
  expect(parseManagedAccount(input)).toMatchObject({email:"new@example.com",phone:"010-1234-5678"});
  for(const x of [{...input,role:"OWNER"},{...input,phone:"123"},{...input,password:"x"}])expect(()=>parseManagedAccount(x)).toThrow();
 });
 it("accepts only explicitly managed account without a TOTP secret",()=>{
  const c:PreviewEmailOtpConfig={account:"new@example.com",recipient:"new@example.com",apiKey:"test",managed:true};
  const a={id:"x",email:c.account,role:"STAFF",is_active:true,password_hash:MANAGED_EMAIL_PASSWORD,mfa_secret_encrypted:null};
  expect(eligibleEmailAccount(a,c)).toBe(true);
  expect(eligibleEmailAccount({...a,password_hash:"old"},c)).toBe(false);
  expect(eligibleEmailAccount({...a,is_active:false},c)).toBe(false);
 });
});
