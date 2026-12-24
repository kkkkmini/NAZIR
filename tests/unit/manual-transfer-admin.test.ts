import {expect,it} from "vitest";
import {handleManualExpiryBatch,parseTransferAdminBody} from "../../src/server/admin/manual-transfer-route";
import {parseManualRefundAction} from "../../src/server/admin/manual-transfer-refund-route";
import {adminCan} from "../../src/server/admin/session-policy";
it("rejects caller-provided account, actor or payment-success fields",()=>{
 const good={amountWon:40000,receivedAt:"2026-12-07T10:00:00Z",transactionReference:"bank-real-ref"};
 expect(parseTransferAdminBody(good,"record")).toEqual({kind:"record",...good});
 for(const extra of [{accountAlias:"other"},{adminId:"x"},{paid:true}])expect(()=>parseTransferAdminBody({...good,...extra},"record")).toThrow();
 expect(()=>parseTransferAdminBody({...good,amountWon:"40000"},"record")).toThrow();
});
it("shares receipt operations while reserving payouts and sales control",()=>{
 for(const action of ["BANK_RECEIPT_READ","BANK_RECEIPT_RECORD","BANK_RECEIPT_APPROVE"]){expect(adminCan("STAFF",action)).toBe(true);expect(adminCan("SUPER_ADMIN",action)).toBe(true);}
 for(const action of ["REFUND_RECORD","REFUND_APPROVE","SALES_CONTROL","ADMIN_MANAGE"]){expect(adminCan("STAFF",action)).toBe(false);expect(adminCan("SUPER_ADMIN",action)).toBe(true);}
});

it("combined confirmation requires order and actual evidence, not a client success flag",()=>{
 const good={orderId:"8a47b2c1-5ed8-4e7d-929d-25e1bf04a642",amountWon:40000,receivedAt:"2026-12-07T10:00:00Z",transactionReference:"bank-real-ref"};
 expect(parseTransferAdminBody(good,"confirm")).toEqual({kind:"confirm",...good});
 expect(parseTransferAdminBody({...good,recordOnly:true},"confirm")).toEqual({kind:"confirm",...good,recordOnly:true});
 expect(()=>parseTransferAdminBody({...good,recordOnly:false},"confirm")).toThrow();
 for(const changes of [{orderId:"x"},{amountWon:0},{transactionReference:null},{receiptId:good.orderId},{verified:true}])expect(()=>parseTransferAdminBody({...good,...changes},"confirm")).toThrow();
});

it("manual refund action rejects client amount and identifiers on preparation, rejects duplicate seats and fake success",()=>{
 const orderId="8a47b2c1-5ed8-4e7d-929d-25e1bf04a642",item="93800000-0000-4000-8000-000000000001";
 const good={action:"prepare",orderId,orderItemIds:[item],intake:{receivedAt:"2026-12-07T10:00:00.000Z",channel:"EMAIL",physicalStatus:"NOT_COLLECTED_CONFIRMED",customerVerified:true}};
 expect(parseManualRefundAction(good)).toMatchObject({action:"prepare",orderId,itemIds:[item]});
 for(const extra of [{amountWon:1},{paymentId:item},{orderItemIds:[item,item]},{intake:{...good.intake,customerVerified:false}}])expect(()=>parseManualRefundAction({...good,...extra})).toThrow();
 const verify={action:"verify",orderId,refundId:item,amountWon:40000,sentAt:"2026-12-07T10:00:00Z",transactionReference:"test-ref"};
 expect(parseManualRefundAction(verify)).toMatchObject(verify);
 expect(()=>parseManualRefundAction({...verify,success:true})).toThrow();
});

it("manual batch expiry is unavailable without isolated runtime and rejects unauthorized requests before DB",async()=>{
 const request=()=>new Request("https://test.example/api/v1/admin/manual-transfer/expire-batch",{method:"POST",headers:{"content-type":"application/json"},body:'{"confirm":true}'});
 const deps={enabled:()=>false,allowPasswordOnly:true,tx:()=>{throw Error("must not access DB");}} as unknown as Parameters<typeof handleManualExpiryBatch>[1];
 expect((await handleManualExpiryBatch(request(),deps)).status).toBe(503);
});

it("parses explicit operator payout attestation without synthetic bank evidence",()=>{const orderId="10000000-0000-4000-8000-000000000001",refundId="10000000-0000-4000-8000-000000000002";const base={orderId,refundId};for(const action of ["begin-payout","attest","payout-details"])expect(parseManualRefundAction({...base,action})).toEqual({...base,action});expect(()=>parseManualRefundAction({...base,action:"attest",amountWon:40000})).toThrow();expect(parseManualRefundAction({...base,action:"register-destination",bank:"은행",accountHolder:"테스트",accountNumber:"123-456-7890"})).toMatchObject({accountNumber:"1234567890"});});

it("allows optional encrypted payout destination at admin cancellation",()=>{const orderId="10000000-0000-4000-8000-000000000001",itemId="10000000-0000-4000-8000-000000000002";const base={action:"cancel",orderId,orderItemIds:[itemId],reason:"고객 요청"};expect(parseManualRefundAction(base)).toMatchObject({action:"cancel"});expect(parseManualRefundAction({...base,destination:{bank:"은행",accountHolder:"테스트",accountNumber:"123-456-7890"}})).toMatchObject({destination:{accountNumber:"1234567890"}});expect(()=>parseManualRefundAction({...base,destination:{bank:"은행"}})).toThrow();});
