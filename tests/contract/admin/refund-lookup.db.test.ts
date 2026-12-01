import { afterAll,beforeAll,describe,expect,inject,it } from 'vitest';
import { cloneTestDb,destroyTestDb,resolveTestServer,type TestDb } from '../schema/helpers/pg';
import { mkWorld,mkAdmin,mkOrder,mkPayment } from '../schema/helpers/fixtures';
import { hashAdminPassword } from '../../../src/server/admin/credentials';
import { loginAdmin,logoutAdmin } from '../../../src/server/admin/session-store';
import { createRefundRequest,parseRefundRequest } from '../../../src/server/admin/refund-request';
import {approveRefund, recordPgExecution } from '../../../src/server/admin/refund-verification';
import { lookupRefundEvidence,type RefundLookupPort } from '../../../src/server/admin/refund-lookup';
import type { SqlExecutor,TxRunner } from '../../../src/server/db/sql';
let db:TestDb;let passwordHash:string;
const password='admin-refund-test';
beforeAll(async()=>{db=await cloneTestDb(resolveTestServer(),inject('templateDb'));passwordHash=await hashAdminPassword(password);});
afterAll(async()=>{if(db)await destroyTestDb(db);});
function runner(failAudit=false):TxRunner{
  return async fn=>{
    const c=await db.pool.connect();
    try{await c.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      const tx:SqlExecutor=async <T>(sql:string,params:unknown[])=>{if(failAudit&&sql.includes('REFUND_SELECT_CANCEL'))await c.query('SELECT 1/0');return (await c.query(sql,params)).rows as T[];};
      const data=await fn(tx);await c.query('COMMIT');return data;
    }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
  };
}
async function fixture(){
  const tx=runner(),w=await mkWorld(db),a=await mkAdmin(db,{password_hash:passwordHash}),o=await mkOrder(db,w.ref(w.u1,w.is1));
  const p=await mkPayment(db,o.id,{status:'SUCCEEDED',role:'EXCESS',approved_amount:100000,provider_payment_id:'pk-'+o.id});
  const auth=(await loginAdmin({tx,allowPasswordOnly:true,limitLogin:async()=>{}},a.email,password,null))!;
  async function request(){const r=await tx(q=>createRefundRequest(q,o.id,parseRefundRequest({paymentId:p.id,refundType:'PAYMENT_EXCESS',amount:50000,reason:'중복 승인'}),a.id));await tx(q=>approveRefund(q,r.id,a.id));await tx(q=>recordPgExecution(q,r.id,a.id,null));return r;}
  const provider:RefundLookupPort={provider:'MOCK',lookup:async()=>({kind:'OBSERVED',provider:'MOCK',paymentKey:p.provider_payment_id,merchantRef:p.merchant_payment_ref,currency:'KRW',merchantVerified:true,cancels:[{id:'cancel-'+o.id,amount:BigInt(50000),state:'SUCCEEDED'}]})};
  return {tx,auth,provider,request,p,cancelId:'cancel-'+o.id};
}
describe('refund evidence selection in PostgreSQL',()=>{
  it('links one cancel to only one refund and preserves the payment ledger',async()=>{
    const f=await fixture(),r=await f.request(),other=await f.request();const deps={tx:f.tx,allowPasswordOnly:true,provider:f.provider};
    expect(await lookupRefundEvidence(deps,f.auth.token,r.id)).toEqual({kind:'SELECT_CANDIDATE',ids:[f.cancelId]});
    expect(await lookupRefundEvidence(deps,f.auth.token,r.id,f.cancelId)).toEqual({kind:'EVIDENCE_MATCHED',id:f.cancelId,selectionRecorded:true});
    expect(await lookupRefundEvidence(deps,f.auth.token,r.id,f.cancelId)).toEqual({kind:'EVIDENCE_MATCHED',id:f.cancelId,selectionRecorded:false});
    expect(await lookupRefundEvidence(deps,f.auth.token,other.id,f.cancelId)).toEqual({kind:'PENDING',reason:'SELECTED_CANCEL_NOT_VERIFIED'});
    expect((await db.query('SELECT status,provider_refund_id FROM refunds WHERE id=$1',[r.id])).rows[0]).toEqual({status:'VERIFYING',provider_refund_id:f.cancelId});
    expect((await db.query('SELECT refunded_amount FROM payments WHERE id=$1',[f.p.id])).rows[0].refunded_amount).toBe('0');
    expect((await db.query("SELECT id FROM admin_audit_logs WHERE action='REFUND_SELECT_CANCEL' AND target_id=$1",[r.id])).rowCount).toBe(1);
  });
  it('rolls back selection if its audit fails',async()=>{
    const f=await fixture(),r=await f.request();
    await expect(lookupRefundEvidence({tx:runner(true),allowPasswordOnly:true,provider:f.provider},f.auth.token,r.id,f.cancelId)).rejects.toThrow();
    expect((await db.query('SELECT status,provider_refund_id FROM refunds WHERE id=$1',[r.id])).rows[0]).toEqual({status:'VERIFYING',provider_refund_id:null});
  });
  it('denies selection if the administrator logs out while PG is responding',async()=>{
    const f=await fixture(),r=await f.request();
    const provider:RefundLookupPort={provider:'MOCK',lookup:async input=>{await logoutAdmin(f.tx,f.auth.token);return f.provider.lookup(input);}};
    expect(await lookupRefundEvidence({tx:f.tx,allowPasswordOnly:true,provider},f.auth.token,r.id,f.cancelId)).toEqual({kind:'UNAUTHORIZED'});
    expect((await db.query('SELECT provider_refund_id FROM refunds WHERE id=$1',[r.id])).rows[0].provider_refund_id).toBeNull();
  });
});
