import {expect,it} from "vitest";
import {parseTransferContact,manualTransferDevEnabled} from "../../src/server/booking/manual-transfer-customer";
it("normalizes self-entered contact and rejects unexpected fields",()=>{
 const input={customerName:" 홍길동 ",customerPhone:"010-1234-5678",depositSenderName:" 홍길동 "};
 expect(parseTransferContact(input)).toEqual({customerName:"홍길동",customerPhone:"01012345678",depositSenderName:"홍길동"});
 for(const p of [{customerName:" "},{customerPhone:"1234"},{depositSenderName:"a\nb"},{verified:true}])expect(()=>parseTransferContact({...input,...p})).toThrow();
});
it("only enables local or test processes with explicit opt-in",()=>{
 const env={NAZIR_RUNTIME_ENV:"test",NAZIR_MANUAL_TRANSFER_DEV_ENABLED:"true"};
 expect(manualTransferDevEnabled(env)).toBe(true);
 expect(manualTransferDevEnabled({...env,VERCEL_ENV:"preview"})).toBe(false);
 expect(manualTransferDevEnabled({...env,NAZIR_RUNTIME_ENV:"production"})).toBe(false);
 expect(manualTransferDevEnabled({NAZIR_RUNTIME_ENV:"test"})).toBe(false);
});
