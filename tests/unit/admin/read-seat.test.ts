import { describe,expect,it } from 'vitest';
import { parseList,listAdmin,maskAdminName,maskAdminPhone,parseMockContactSearch,searchMockContacts,matchesMockContact,MOCK_CONTACT_SCAN_MAX } from '../../../src/server/admin/queries';
import { changeSeat } from '../../../src/server/admin/seat-mutations';
import { handleAdminRead,handleMockContactSearch,type AdminReadDeps } from '../../../src/server/admin/read-route';
import { handleAdminSeat } from '../../../src/server/admin/seat-route';
import { encryptPii } from '../../../src/server/lib/crypto/pii';
import type { SqlExecutor } from '../../../src/server/db/sql';
const id='10000000-0000-4000-8000-000000000001';
const keys={name:'test',currentVersion:'v1',keys:new Map([['v1',Buffer.alloc(32,4)]])};
const forbidden=()=>{throw new Error('unexpected DB access');};
const deps:AdminReadDeps={allowPasswordOnly:true,security:()=>({appOrigin:'https://example.test',csrfKeys:keys}),tx:async()=>forbidden(),limitLogin:async()=>forbidden(),piiKeys:()=>keys};
describe('admin read projections and validation',()=>{
  it('bounds pagination and rejects malformed, repeated or unknown filters',()=>{
    expect(parseList('orders',new URLSearchParams()).limit).toBe(50);
    for(const q of ['limit=101','offset=-1','limit=0','limit=1&limit=2','status=UNKNOWN','role=PRIMARY','sessionId=bad','x=1'])expect(()=>parseList('orders',new URLSearchParams(q))).toThrow();
  });
  it('supports payment and review filters',()=>{
    expect(parseList('payments',new URLSearchParams('status=SUCCEEDED&role=EXCESS')).role).toBe('EXCESS');
    expect(parseList('review-cases',new URLSearchParams('severity=CRITICAL')).severity).toBe('CRITICAL');
  });
  it('masks personal data, fails closed for malformed values',()=>{
    expect(maskAdminPhone('010-1234-5678')).toBe('*******5678');expect(maskAdminPhone('not a phone')).toBeNull();expect(maskAdminName('홍길동')).toBe('홍**');
  });
  it('returns only masked fields and parameterized search, with bounded lookahead',async()=>{
    const phone=encryptPii(keys,'orders.customer_phone','01012345678');const name=encryptPii(keys,'orders.customer_name','홍길동');
    const exec:SqlExecutor=async <T>(sql:string,params:unknown[])=>{expect(sql).toContain('t.order_number=$1');expect(sql).not.toContain('NZ-001');expect(params).toEqual(['NZ-001',2,0]);return [{id,customer_name:name,customer_phone:phone},{id:'next'}] as T[];};
    const p=await listAdmin(exec,'orders',parseList('orders',new URLSearchParams('orderNumber=NZ-001&limit=1')),()=>keys);
    expect(p.items).toEqual([{id,customerName:'홍**',customerPhone:'*******5678'}]);expect(p.hasMore).toBe(true);expect(JSON.stringify(p)).not.toContain(phone);
  });
  it('requires administrator token before accessing storage',async()=>{
    expect((await handleAdminRead(new Request('https://example.test'),deps,{kind:'orders'})).status).toBe(401);
    expect((await handleAdminRead(new Request('https://example.test'),{...deps,allowPasswordOnly:false},{kind:'orders'})).status).toBe(503);
  });
  it('requires CSRF before seat mutation',async()=>{
    const r=await handleAdminSeat(new Request('https://example.test',{method:'POST'}),{...deps,expire:async()=>forbidden()},id,'SEAT_BLOCK');expect(r.status).toBe(403);
  });
});
function seatExec(status:string,live=false,owner:string|null=null,reserve=false,operator=false){const calls:string[]=[];const tx:SqlExecutor=async <T>(sql:string)=>{calls.push(sql);if(sql.includes('FOR UPDATE'))return [{status,sold_order_item_id:owner,reserve_release_eligible:reserve}] as T[];if(sql.includes('FROM seat_holds'))return (live?[{id}]:[]) as T[];if(sql.includes('FROM seat_status_logs'))return [{operator_block:operator}] as T[];return [{id,open:true}] as T[];};return {calls,tx};}
describe('seat mutation safety',()=>{
  it('locks, checks hold, writes seat and both audit records',async()=>{const {calls,tx}=seatExec('AVAILABLE');expect(await changeSeat(tx,id,'SEAT_BLOCK',id)).toEqual({id,status:'BLOCKED',changed:true});expect(calls.map(s=>s.split(' ')[0])).toEqual(['SELECT','SELECT','UPDATE','INSERT','INSERT']);expect(calls[3]).toContain('seat_status_logs');expect(calls[4]).toContain('admin_audit_logs');});
  it('refuses any live hold without writing',async()=>{const {calls,tx}=seatExec('AVAILABLE',true);await expect(changeSeat(tx,id,'SEAT_BLOCK',id)).rejects.toMatchObject({code:'INVALID_STATE_TRANSITION'});expect(calls).toHaveLength(2);});
  it('refuses sold seat',async()=>{const {calls,tx}=seatExec('SOLD',false,id);await expect(changeSeat(tx,id,'SEAT_BLOCK',id)).rejects.toThrow();expect(calls).toHaveLength(1);});
  it('unblocks safely and repeated request does not write logs',async()=>{const unknown=seatExec('BLOCKED');await expect(changeSeat(unknown.tx,id,'SEAT_UNBLOCK',id,'approved')).rejects.toMatchObject({details:{reason:'RESERVE_NOT_APPROVED'}});const a=seatExec('BLOCKED',false,null,true);expect((await changeSeat(a.tx,id,'SEAT_UNBLOCK',id,'approved')).status).toBe('AVAILABLE');const b=seatExec('AVAILABLE');expect((await changeSeat(b.tx,id,'SEAT_UNBLOCK',id,'approved')).changed).toBe(false);expect(b.calls).toHaveLength(2);});
});

it('reopens proven operator blocks but not unknown restricted seats',async()=>{const yes=seatExec('BLOCKED',false,null,false,true);expect((await changeSeat(yes.tx,id,'SEAT_UNBLOCK',id,'operator reopen')).changed).toBe(true);const no=seatExec('BLOCKED');await expect(changeSeat(no.tx,id,'SEAT_UNBLOCK',id,'operator reopen')).rejects.toMatchObject({details:{reason:'RESERVE_NOT_APPROVED'}});});

it('unmasks only mock orders when the caller has explicit rehearsal access',async()=>{const row={id,customer_name:encryptPii(keys,'orders.customer_name','테스트'),customer_phone:encryptPii(keys,'orders.customer_phone','01012345678')};const tx:SqlExecutor=async<T>()=>[{...row,mockContact:true},{...row,mockContact:false}] as T[];const p=parseList('orders',new URLSearchParams());const full=await listAdmin(tx,'orders',p,()=>keys,true);expect(full.items[0]).toMatchObject({customerName:'테스트',customerPhone:'01012345678',contactUnmasked:true});expect(full.items[1]).toMatchObject({customerName:'테**',customerPhone:'*******5678'});const masked=await listAdmin(tx,'orders',p,()=>keys);expect(masked.items[0]).not.toHaveProperty('contactUnmasked');expect(masked.items[0]).toMatchObject({customerName:'테**'});});

it('validates private contact query and does not accept arbitrary fields',()=>{
 expect(parseMockContactSearch({q:' 홍길동 ',limit:10,offset:1}).query).toBe('홍길동');
 for(const value of [{q:'x'},{q:'abc',limit:'10'},{q:'abc',raw:true},{q:'a\nb'},{q:'abc',limit:101}])expect(()=>parseMockContactSearch(value)).toThrow();
});
it('filters encrypted mock contact data before pagination; phone formatting and partial names',async()=>{
 const rows=['홍길동','김테스트','홍길순'].map((name,i)=>({id:String(i),orderNumber:'NZ-'+i,mockContact:true,customer_name:encryptPii(keys,'orders.customer_name',name),customer_phone:encryptPii(keys,'orders.customer_phone','0101234567'+i)}));
 const tx:SqlExecutor=async<T>(sql:string,params:unknown[])=>{expect(sql).toContain("v.provider='MOCK'");expect(sql).not.toContain('홍길');expect(params).toEqual([MOCK_CONTACT_SCAN_MAX+1]);return rows as T[];};
 const p=parseMockContactSearch({q:'홍길',limit:1,offset:1});
 const result=await searchMockContacts(tx,p.query,p.params,()=>keys);expect(result.items.map(r=>r.id)).toEqual(['2']);expect(result.hasMore).toBe(false);
 expect(matchesMockContact(rows[0],keys,'010-1234-5670')).toBe(true);expect(matchesMockContact(rows[0],keys,'5670')).toBe(true);expect(matchesMockContact(rows[0],keys,'010')).toBe(false);
});

it('does not scan contacts in disabled environments or without authentication',async()=>{
 const req=new Request('https://example.test',{method:'POST',body:'{"q":"테스트"}'});
 expect((await handleMockContactSearch(req,deps)).status).toBe(503);
 expect((await handleMockContactSearch(req,{...deps,expireDue:async()=>forbidden(),limitContactSearch:async()=>forbidden()})).status).toBe(401);
});
