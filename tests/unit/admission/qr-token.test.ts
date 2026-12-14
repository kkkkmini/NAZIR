import { describe, expect, it } from "vitest";
import { signAdmissionQr, verifyAdmissionQr } from "@/server/admission/qr-token";
const number="NZR-12345678-1234-1234-1234-123456789abc";
const keys={currentVersion:"v1",keys:new Map([["v1",Buffer.alloc(32,1)],["v2",Buffer.alloc(32,2)]])};
describe("admission QR codec",()=>{
 it("signs only a ticket identifier and validates the signature",()=>{
   const token=signAdmissionQr(keys,number);
   expect(verifyAdmissionQr(keys,token)).toBe(number);
   expect(verifyAdmissionQr(keys,token.replace("789abc","789abd"))).toBeNull();
   expect(verifyAdmissionQr(keys,token.replace(".v1.",".v2."))).toBeNull();
   expect(verifyAdmissionQr(keys,number)).toBeNull();
 });
 it("accepts retained key versions but rejects unknown and weak keys",()=>{
   const token=signAdmissionQr(keys,number);
   expect(verifyAdmissionQr({...keys,currentVersion:"v2"},token)).toBe(number);
   expect(verifyAdmissionQr({currentVersion:"v2",keys:new Map([["v2",Buffer.alloc(32,2)]])},token)).toBeNull();
   expect(verifyAdmissionQr({currentVersion:"v1",keys:new Map([["v1",Buffer.alloc(8)]])},token)).toBeNull();
   expect(()=>signAdmissionQr(keys,"bad")).toThrow();
 });
});
