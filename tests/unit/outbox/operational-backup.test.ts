import {describe,expect,it} from "vitest";
import {BACKUP_TABS,backupRequests,readOperationalBackup} from "../../../src/server/outbox/operational-backup";
import {encryptPii} from "../../../src/server/lib/crypto/pii";
import type {Keyring} from "../../../src/server/lib/secrets";
import type {SqlExecutor} from "../../../src/server/db/sql";
const ring:Keyring={name:"test",currentVersion:"v1",keys:new Map([["v1",Buffer.alloc(32,1)]])};
const grids=BACKUP_TABS.map<{title:string;sheetId:number;gridProperties:{rowCount:number;columnCount:number}}>((title,sheetId)=>({title,sheetId,gridProperties:{rowCount:100,columnCount:15}})).concat([{title:"비상 운영",sheetId:99,gridProperties:{rowCount:100,columnCount:15}}]);
describe("operational backup",()=>{
 it("writes literal cells atomically and excludes manual tab",()=>{
 const tabs=BACKUP_TABS.map(name=>({name,rows:[["header"],["=IMPORTXML(1)"]]}));
 const requests=backupRequests(tabs,grids);
 expect(requests).toHaveLength(5);
 expect(requests.every(r=>r.updateCells.range.sheetId!==99)).toBe(true);
 expect(requests[0].updateCells.rows[1].values[0].userEnteredValue).toEqual({stringValue:"=IMPORTXML(1)"});
 expect(requests[0].updateCells.range.endRowIndex).toBe(100);
 expect(()=>backupRequests(tabs,grids.slice(1))).toThrow();
 expect(()=>backupRequests([...tabs,{name:"비상 운영",rows:[["x"]]}],grids)).toThrow();
 expect(()=>backupRequests(tabs.map(t=>({...t,rows:Array.from({length:101},()=>["x"])})),grids)).toThrow();
 });
 it("preserves current seats separately from original seats and exports only allowlisted PII",async()=>{
 const order={number:"NZ-202612-000001",name:encryptPii(ring,"orders.customer_name","테스트"),phone:encryptPii(ring,"orders.customer_phone","010-0000-0000"),sender:null,starts:"2027-02-12T07:00:00Z",status:"PAID",total:"50000",approved:"50000",refunded:"40000",created:"2026-12-16T00:00:00Z",reported:null,paid:null,original:"A1, A2",active:"A1",count:1,discountKind:"NAZIR_FAMILY",familyMemberName:encryptPii(ring,"orders.discount_family_member_name","테스트 배우"),originalCount:2};
 const added=[["NON_CAPITAL_REGION","수도권 외 지역권 할인"],["DISABILITY","장애인 할인"],["SENIOR","경로 할인"],["YOUTH","유스 할인"],["EARLY_BIRD","얼리버드 할인"]] as const;
 const responses=[[{at:"2026-12-16T00:00:00Z"}],[order,...added.map(([discountKind])=>({...order,discountKind,familyMemberName:null,total:discountKind==="EARLY_BIRD"?"40000":"50000"}))],[],[]];
 let n=0;const sql:SqlExecutor=async<T>()=>responses[n++] as T[];
 const tabs=await readOperationalBackup(sql,ring);
 expect(tabs[0].rows[1]).toEqual(["NZ-202612-000001","테스트","010-0000-0000","2027-02-12 16:00:00","A1, A2","A1",1,"PAID","50000","2026-12-16 09:00:00","나지르 가족 할인",30000,"테스트 배우"]);
 for (const [index,[kind,label]] of added.entries()) { expect(tabs[0].rows[index+2].slice(10)).toEqual([label,kind==="EARLY_BIRD"?40000:30000,""]); }
 expect(tabs[0].rows[0][12]).toBe("나지르 팀원 성명");
 expect(tabs[1].rows[1][4]).toBe("40000");
 expect(JSON.stringify(tabs)).not.toContain(order.name);
 expect(JSON.stringify(tabs)).not.toContain(order.familyMemberName);
 expect(n).toBe(4);
 });
});
