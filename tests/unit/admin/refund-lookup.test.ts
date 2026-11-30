import { describe,expect,it } from 'vitest';
import { lookupRefundEvidence,type RefundLookupDeps } from '../../../src/server/admin/refund-lookup';
import type { CancelObservation } from '../../../src/server/admin/refund-verification';
import type { SqlExecutor,TxRunner } from '../../../src/server/db/sql';
const id='10000000-0000-4000-8000-000000000001',token='A'.repeat(43);
const observed:CancelObservation={kind:'OBSERVED',provider:'MOCK',paymentKey:'pk',merchantRef:'ref',currency:'KRW',merchantVerified:true,cancels:[{id:'cancel-1',amount:BigInt(100),state:'SUCCEEDED'}]};
function fixture(options:{revoke?:boolean;changed?:boolean;linked?:boolean;unavailable?:boolean;selected?:string;noProvider?:boolean}={}){
  let transactions=0,active=false,lookups=0;
  const calls:string[]=[];
  const tx:TxRunner=async fn=>{
    transactions++;active=true;
    const sql:SqlExecutor=async <T>(q:string)=>{
      calls.push(q);
      if(q.includes('SELECT admin_id FROM admin_sessions'))return [{admin_id:id}] as T[];
      if(q.includes('FROM admins WHERE'))return [{id,email:'a@example.test',name:'a',role:'STAFF',is_active:!(options.revoke&&transactions===2),password_hash:'x',mfa_secret_encrypted:null}] as T[];
      if(q.includes('FROM admin_sessions WHERE'))return [{id,admin_id:id,status:'ACTIVE',idle_ms:2000,absolute_ms:3000,mfa_verified_at:null}] as T[];
      if(q.includes('clock_timestamp()) * 1000'))return [{ms:1000}] as T[];
      if(q.includes('JOIN payments p'))return [{id,order_id:id,payment_id:id,refund_status:options.changed&&transactions===2?'WITHDRAWN':'VERIFYING',refund_provider:'MOCK',provider_refund_id:options.selected??null,total_amount:'100',pg_executed_by_admin_id:id,payment_status:'SUCCEEDED',payment_provider:'MOCK',payment_key:'pk',merchant_ref:'ref',currency:'KRW'}] as T[];
      if(q.includes('SELECT provider_refund_id FROM refunds'))return (options.linked?[{provider_refund_id:'cancel-1'}]:[]) as T[];
      return [{id}] as T[];
    };
    try{return await fn(sql);}finally{active=false;}
  };
  const deps:RefundLookupDeps={tx,allowPasswordOnly:true,provider:options.noProvider?null:{provider:'MOCK',lookup:async input=>{expect(active).toBe(false);expect(input).toEqual({paymentKey:'pk',merchantRef:'ref'});lookups++;if(options.unavailable)throw new Error('offline');return observed;}}};
  return {deps,calls,lookups:()=>lookups,transactions:()=>transactions};
}
describe('refund lookup orchestration',()=>{
  it('authenticates and queries outside tx, without selecting automatically',async()=>{
    const f=fixture();expect(await lookupRefundEvidence(f.deps,token,id)).toEqual({kind:'SELECT_CANDIDATE',ids:['cancel-1']});expect(f.lookups()).toBe(1);expect(f.transactions()).toBe(2);expect(f.calls.some(q=>q.startsWith('UPDATE refunds'))).toBe(false);
  });
  it('records matched selection and audit only; no financial state write',async()=>{
    const f=fixture();expect(await lookupRefundEvidence(f.deps,token,id,'cancel-1')).toEqual({kind:'EVIDENCE_MATCHED',id:'cancel-1',selectionRecorded:true});
    expect(f.calls.filter(q=>q.startsWith('UPDATE refunds'))).toHaveLength(1);expect(f.calls.at(-1)).toContain('admin_audit_logs');
    expect(f.calls.some(q=>/UPDATE (payments|tickets|session_seats|orders|purchase_quotas)/.test(q))).toBe(false);
  });
  it('rechecks auth after PG call',async()=>{const f=fixture({revoke:true});expect(await lookupRefundEvidence(f.deps,token,id,'cancel-1')).toEqual({kind:'UNAUTHORIZED'});expect(f.calls.some(q=>q.startsWith('UPDATE refunds'))).toBe(false);});
  it('rejects stale refund state',async()=>{const f=fixture({changed:true});expect(await lookupRefundEvidence(f.deps,token,id,'cancel-1')).toEqual({kind:'PENDING',reason:'REFUND_CHANGED'});});
  it('rejects an already-linked transaction',async()=>{const f=fixture({linked:true});expect(await lookupRefundEvidence(f.deps,token,id,'cancel-1')).toEqual({kind:'PENDING',reason:'SELECTED_CANCEL_NOT_VERIFIED'});expect(f.calls.some(q=>q.startsWith('UPDATE refunds'))).toBe(false);});
  it('replays a matched existing selection without rewriting',async()=>{const f=fixture({selected:'cancel-1'});expect(await lookupRefundEvidence(f.deps,token,id)).toEqual({kind:'EVIDENCE_MATCHED',id:'cancel-1',selectionRecorded:false});expect(f.calls.some(q=>q.startsWith('UPDATE refunds'))).toBe(false);});
  it('does not replace a recorded selection',async()=>{const f=fixture({selected:'other'});expect(await lookupRefundEvidence(f.deps,token,id,'cancel-1')).toEqual({kind:'PENDING',reason:'SELECTION_ALREADY_RECORDED'});expect(f.lookups()).toBe(0);});
  it('fails closed on provider failure or missing adapter',async()=>{for(const opts of [{unavailable:true},{noProvider:true}]){const f=fixture(opts);expect(await lookupRefundEvidence(f.deps,token,id)).toEqual({kind:'PENDING',reason:'PROVIDER_UNAVAILABLE'});expect(f.calls.some(q=>q.startsWith('UPDATE refunds'))).toBe(false);}});
  it('rejects missing session before PG call',async()=>{const f=fixture();expect(await lookupRefundEvidence(f.deps,null,id)).toEqual({kind:'UNAUTHORIZED'});expect(f.lookups()).toBe(0);});
});
