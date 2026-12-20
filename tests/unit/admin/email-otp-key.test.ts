import {describe,expect,it} from 'vitest';
import {parseEmailOtpKey} from '../../../src/server/admin/email-otp-key';
describe('email OTP HMAC key',()=>{
 it('requires a canonical 32-byte base64url key',()=>{
  const key=Buffer.alloc(32,7);
  expect(parseEmailOtpKey(key.toString('base64url'))).toEqual(key);
  for(const invalid of ['',key.toString('base64'), 'A'.repeat(42),'A'.repeat(42)+'B'])expect(()=>parseEmailOtpKey(invalid)).toThrow('INVALID_EMAIL_OTP_KEY');
 });
});
