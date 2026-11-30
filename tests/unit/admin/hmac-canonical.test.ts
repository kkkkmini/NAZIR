import { describe,expect,it } from 'vitest';
import { signVersioned,verifyVersioned } from '../../../src/server/lib/crypto/hmac';
const ring={name:'test',currentVersion:'v1',keys:new Map([['v1',Buffer.alloc(32,7)]])};
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
describe('canonical HMAC token encoding',()=>{
  it('accepts exactly one last character, rejecting all alternate padding-bit encodings',()=>{
    for(let i=0;i<64;i++){
      const message=`binding-${i}`,token=signVersioned(ring,'csrf',message);
      const prefix=token.slice(0,-1),last=token.at(-1)!;
      for(const char of alphabet)expect(verifyVersioned(ring,'csrf',message,prefix+char)).toBe(char===last);
    }
  });
});
