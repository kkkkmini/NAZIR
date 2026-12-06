import { describe,expect,it } from 'vitest';
import { listAudit } from '../../../src/server/admin/audit-read';
import type { SqlExecutor } from '../../../src/server/db/sql';
describe('admin audit read',()=>{
  it('uses bounded parameterized filters and excludes sensitive fields',async()=>{
    const exec:SqlExecutor=async <T>(sql:string,params:unknown[])=>{expect(sql).toContain('action=$1');expect(sql).not.toMatch(/evidence_note|ip_address|user_agent/);expect(sql).toContain("CASE WHEN l.action IN ('SEAT_BLOCK','SEAT_UNBLOCK','RESERVE_RELEASE')");expect(params).toEqual(['REFUND_COMPLETE',2,0]);return [{id:'a'},{id:'b'}] as T[];};
    expect(await listAudit(exec,new URLSearchParams('action=REFUND_COMPLETE&limit=1'))).toEqual({items:[{id:'a'}],limit:1,offset:0,hasMore:true});
  });
  it('rejects duplicate, unbounded or unexpected filters',async()=>{
    const exec:SqlExecutor=async()=>{throw new Error('unexpected query');};
    for(const q of ['limit=101','limit=1&limit=2','offset=10001','adminId=x','action=x','raw=true'])await expect(listAudit(exec,new URLSearchParams(q))).rejects.toMatchObject({code:'VALIDATION_FAILED'});
  });
});
