import {expect,it} from "vitest";
import {parseTransferAdminBody} from "../../src/server/admin/manual-transfer-route";
import {adminCan} from "../../src/server/admin/session-policy";
it("rejects caller-provided account, actor or payment-success fields",()=>{
 const good={amountWon:40000,receivedAt:"2026-12-07T10:00:00Z",transactionReference:"bank-real-ref"};
 expect(parseTransferAdminBody(good,"record")).toEqual({kind:"record",...good});
 for(const extra of [{accountAlias:"other"},{adminId:"x"},{paid:true}])expect(()=>parseTransferAdminBody({...good,...extra},"record")).toThrow();
 expect(()=>parseTransferAdminBody({...good,amountWon:"40000"},"record")).toThrow();
});
it("keeps new financial capabilities restricted to super admin pending operating policy",()=>{
 for(const action of ["BANK_RECEIPT_READ","BANK_RECEIPT_RECORD","BANK_RECEIPT_APPROVE"]){expect(adminCan("STAFF",action)).toBe(false);expect(adminCan("SUPER_ADMIN",action)).toBe(true);}
});
