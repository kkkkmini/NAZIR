import {expect,it} from "vitest";
import {parseAmountReview} from "../../src/server/booking/manual-receipt-amount-review";
it("accepts only cumulative amounts and revision, never bank evidence or payment flags",()=>{
 const orderId="8a47b2c1-5ed8-4e7d-929d-25e1bf04a642",good={orderId,expectedId:null,action:"record",amountWon:120000};
 expect(parseAmountReview(good)).toEqual(good);
 for(const bad of [{amountWon:-1},{amountWon:1.5},{amountWon:"120000"},{receivedAt:"x"},{transactionReference:"x"},{paid:true},{expectedId:"x"}])expect(()=>parseAmountReview({...good,...bad})).toThrow();
 expect(parseAmountReview({...good,action:"correct",expectedId:orderId})).toMatchObject({action:"correct"});
 expect(parseAmountReview({...good,amountWon:0})).toMatchObject({amountWon:0});
 expect(()=>parseAmountReview({orderId,expectedId:null,action:"verify_return"})).toThrow();
 expect(parseAmountReview({orderId,expectedId:orderId,action:"claim_return"})).toMatchObject({action:"claim_return"});
});
