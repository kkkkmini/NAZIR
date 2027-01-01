import {it,expect} from "vitest";
import {summary,shift,percent,together,type Report} from "@/shared/sales-analysis";
const show="2027-02-12 16:00";
const data:Report={asOf:"2027-01-01 09:00",traffic:[],sales:[{show,day:"2027-01-01",weekday:4,hour:8,discount:"NONE",size:2,orders:1,revenue:80000}],seats:Array.from({length:20},(_,i)=>({show,key:String(i),status:i<2?"SOLD":i<12?"AVAILABLE":"BLOCKED"}))};
it("counts seats, excludes blocked seats and keeps the weekly target as seats sell",()=>{
 expect(summary(data)[0]).toMatchObject({sold:2,left:10,recent:2,target:2,first:"2027-01-01"});
 expect(summary({...data,asOf:"2027-01-07"})[0].target).toBe(2);
 expect(summary({...data,asOf:"2027-01-08"})[0].recent).toBe(0);
 expect(summary({...data,asOf:"2027-02-12"})[0].target).toBe(0);
});
it("excludes missing denominator and crosses calendar years",()=>{
 expect(percent(0,0)).toBe("—");
 expect(shift("2027-01-01",-1)).toBe("2026-12-31");
});
it("does not join across an aisle, unavailable seats, or rows",()=>{
 const cells=[1,2,3,5,6,7,8,9,10].map((col,i)=>({row:i===8?"B":"A",col,key:String(col)}));
 const available=new Set(cells.map(c=>c.key));available.delete("6");
 const result=together(cells,available,2);
 expect(result.groups).toBe(2);
 expect([...result.eligible]).toEqual(["1","2","3","7","8","9"]);
 expect(together(cells,available,4).groups).toBe(0);
});
