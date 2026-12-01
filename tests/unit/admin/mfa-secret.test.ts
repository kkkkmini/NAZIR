import {describe,it,expect} from 'vitest';
import {randomBytes} from 'node:crypto';
import {parseMfaKey,encryptMfaSecret,decryptMfaSecret} from '../../../src/server/admin/mfa-secret';
describe('admin MFA secret envelope',()=>{
 const key=randomBytes(32),secret=randomBytes(20),id='10000000-0000-4000-8000-000000000001';
 it('uses randomized authenticated encryption',()=>{const a=encryptMfaSecret(key,id,secret),b=encryptMfaSecret(key,id,secret);expect(a).not.toBe(b);expect(decryptMfaSecret(key,id,a)).toEqual(secret);});
 it('binds ciphertext to account and key',()=>{const a=encryptMfaSecret(key,id,secret);expect(()=>decryptMfaSecret(key,id+'x',a)).toThrow();expect(()=>decryptMfaSecret(randomBytes(32),id,a)).toThrow();});
 it('rejects tampering and malformed envelopes',()=>{const a=encryptMfaSecret(key,id,secret);const parts=a.split('.');parts[2]=(parts[2][0]==='A'?'B':'A')+parts[2].slice(1);expect(()=>decryptMfaSecret(key,id,parts.join('.'))).toThrow();expect(()=>decryptMfaSecret(key,id,'v2.bad')).toThrow();});
 it('requires a canonical dedicated 32-byte key',()=>{expect(parseMfaKey(key.toString('base64url'))).toEqual(key);for(const x of ['', 'password',key.toString('base64')])expect(()=>parseMfaKey(x)).toThrow();});
});
