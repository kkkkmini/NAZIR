import { describe,expect,it } from 'vitest';
import { listAudit } from '../../../src/server/admin/audit-read';
import type { SqlExecutor } from '../../../src/server/db/sql';
describe('admin audit read',()=>{
  it('uses bounded parameterized filters and excludes sensitive fields',async()=>{
    const exec:SqlExecutor=async <T>(sql:string,params:unknown[])=>{expect(sql).toContain('action=$1');expect(sql).not.toMatch(/evidence_note|ip_address|user_agent/);expect(sql).toContain("CASE WHEN l.action IN ('SEAT_BLOCK','SEAT_UNBLOCK','RESERVE_RELEASE','SEAT_MOVE')");expect(params).toEqual(['REFUND_COMPLETE',2,0]);return [{id:'a'},{id:'b'}] as T[];};
    expect(await listAudit(exec,new URLSearchParams('action=REFUND_COMPLETE&limit=1'))).toEqual({items:[{id:'a'}],limit:1,offset:0,hasMore:true});
  });
  it('rejects duplicate, unbounded or unexpected filters',async()=>{
    const exec:SqlExecutor=async()=>{throw new Error('unexpected query');};
    for(const q of ['limit=101','limit=1&limit=2','offset=10001','adminId=x','action=x','raw=true'])await expect(listAudit(exec,new URLSearchParams(q))).rejects.toMatchObject({code:'VALIDATION_FAILED'});
  });
});

it('searches server-side across authorized audit fields with literal parameters',async()=>{const tx:SqlExecutor=async<T>(sql:string,params:unknown[])=>{expect(sql).toContain('lower($1::text)');expect(sql).toContain('o.order_number');expect(sql).toContain('r.order_id');expect(sql).toContain('BANK_EXCEPTION_RETURN_VERIFIED');expect(sql).not.toContain('referenceHash');expect(sql).toContain('s.seat_label');expect(params).toEqual(["테스트 %",51,0]);return [] as T[];};expect((await listAudit(tx,new URLSearchParams({q:"테스트 %"}))).items).toEqual([]);});

it('uses KST calendar day filter and rejects invalid days',async()=>{const tx:SqlExecutor=async<T>(sql:string,args:unknown[])=>{expect(sql).toContain("Asia/Seoul");expect(sql).toContain("$1::int - 1");expect(args).toEqual([7,51,0]);return [] as T[];};await listAudit(tx,new URLSearchParams('days=7'));await expect(listAudit(tx,new URLSearchParams('days=0'))).rejects.toMatchObject({code:'VALIDATION_FAILED'});});

it("binds period after actor and action filters",async()=>{const tx:SqlExecutor=async<T>(sql:string,args:unknown[])=>{expect(sql).toContain("$3::int - 1");expect(sql).toContain("LIMIT $4::int OFFSET $5::int");expect(args).toEqual(["00000000-0000-4000-8000-000000000001","ADMIN_LOGIN",7,51,0]);return [] as T[];};await listAudit(tx,new URLSearchParams("adminId=00000000-0000-4000-8000-000000000001&action=ADMIN_LOGIN&days=7"));});

it("groups related operations server-side without truncating audit history",async()=>{
 const tx:SqlExecutor=async<T>(sql:string,args:unknown[])=>{expect(sql).toContain("l.action IN ($1,$2,$3,$4,$5)");expect(args).toEqual(["MANUAL_SALES_CONTROL","SEAT_BLOCK","SEAT_UNBLOCK","SEAT_MOVE","RESERVE_RELEASE",51,0]);return [] as T[];};
 await listAudit(tx,new URLSearchParams("actionGroup=seat"));
});
it("other group retains uncategorized and future operations; rejects invalid/mixed filters",async()=>{
 const tx:SqlExecutor=async<T>(sql:string,args:unknown[])=>{expect(sql).toContain("l.action NOT IN (");expect(args).toContain("ADMIN_LOGIN");expect(args).toContain("REFUND_COMPLETE");return [] as T[];};
 await listAudit(tx,new URLSearchParams("actionGroup=other"));
 for(const q of ["actionGroup=unknown","actionGroup=seat&action=SEAT_MOVE"])await expect(listAudit(tx,new URLSearchParams(q))).rejects.toMatchObject({code:"VALIDATION_FAILED"});
});
