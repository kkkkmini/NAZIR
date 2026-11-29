import { describe,expect,it } from 'vitest';
import { parseRefundRequest,checkRefundBudget,refundTotal } from '../../../src/server/admin/refund-request';
import { parseReviewAction,reviewCapability,acknowledgeReview } from '../../../src/server/admin/review-actions';
import { adminCan } from '../../../src/server/admin/session-policy';
import type { SqlExecutor } from '../../../src/server/db/sql';
const id='10000000-0000-4000-8000-000000000001',id2='10000000-0000-4000-8000-000000000002';
const seat={paymentId:id,refundType:'SEAT',items:[{orderItemId:id2,amount:70000}],reason:'고객 요청'};
const excess={paymentId:id,refundType:'PAYMENT_EXCESS',amount:100,reason:'중복 승인'};
const payment={status:'SUCCEEDED',role:'PRIMARY',approved:BigInt(100),refunded:BigInt(20),completed:BigInt(20),inProgress:BigInt(30)};
describe('refund request validation',()=>{
  it('accepts exact seat request and computes amount',()=>expect(refundTotal(parseRefundRequest(seat))).toBe(BigInt(70000)));
  it('accepts excess without items',()=>expect(refundTotal(parseRefundRequest(excess))).toBe(BigInt(100)));
  it.each([0,-1,0.5,Number.MAX_SAFE_INTEGER+1,'100',null])('rejects invalid amount %s',amount=>expect(()=>parseRefundRequest({...excess,amount})).toThrow());
  it('rejects duplicated order items and injected fields',()=>{expect(()=>parseRefundRequest({...seat,items:[seat.items[0],seat.items[0]]})).toThrow();expect(()=>parseRefundRequest({...excess,items:[]})).toThrow();expect(()=>parseRefundRequest({...seat,adminId:id})).toThrow();});
  it('accepts exact remaining budget',()=>expect(()=>checkRefundBudget(payment,'SEAT',BigInt(50))).not.toThrow());
  it('rejects excess beyond remaining budget',()=>expect(()=>checkRefundBudget(payment,'SEAT',BigInt(51))).toThrow());
  it('rejects nonapproved, wrong role and ledger mismatch',()=>{expect(()=>checkRefundBudget({...payment,status:'UNKNOWN'},'SEAT',BigInt(1))).toThrow();expect(()=>checkRefundBudget(payment,'PAYMENT_EXCESS',BigInt(1))).toThrow();expect(()=>checkRefundBudget({...payment,completed:BigInt(19)},'SEAT',BigInt(1))).toThrow();});
});
describe('review case action safety',()=>{
  it('requires explicit action and reason',()=>{expect(()=>parseReviewAction({action:'PATCH',note:'a'})).toThrow();expect(()=>parseReviewAction({action:'ACKNOWLEDGE',note:''})).toThrow();expect(parseReviewAction({action:'ACKNOWLEDGE',note:'확인'}).action).toBe('ACKNOWLEDGE');});
  it('evidence actions need evidence and SUPER_ADMIN',()=>{expect(()=>parseReviewAction({action:'RESOLVE_AS_FAILED_WITH_EVIDENCE',note:'확인'})).toThrow();for(const action of ['FULFILL_AFTER_VERIFICATION','RESOLVE_AS_FAILED_WITH_EVIDENCE','RESOLVE_AS_APPROVED_WITH_EVIDENCE'] as const){expect(adminCan('STAFF',reviewCapability(action))).toBe(false);expect(adminCan('SUPER_ADMIN',reviewCapability(action))).toBe(true);}});
  it('refuses critical case without writing',async()=>{let n=0;const tx:SqlExecutor=async <T>()=>{n++;return [{severity:'CRITICAL',status:'OPEN',resolution_action:null}] as T[];};await expect(acknowledgeReview(tx,id,id2,'확인')).rejects.toThrow();expect(n).toBe(1);});
  it('writes only once for INFO cases',async()=>{let n=0;const tx:SqlExecutor=async <T>()=>{n++;return [{severity:'INFO',status:'RESOLVED',resolution_action:'ACKNOWLEDGE'}] as T[];};expect((await acknowledgeReview(tx,id,id2,'확인')).changed).toBe(false);expect(n).toBe(1);});
});
