import {describe,expect,it} from "vitest";
import {parseFieldInput,sameKstSalesDay} from "@/server/admin/field-seats";
import {canWalkInToday} from "@/components/admin/seats/field-allocation";
const id="10000000-0000-4000-8000-000000000001",seat="10000000-0000-4000-8000-000000000002";
describe("field seat input and sale window",()=>{
 it("requires unique seats, name, and explicit actual receipt confirmation for sales",()=>{
  const body={action:"INVITATION",sessionId:id,seatIds:[seat],name:"초청 테스트"};
  expect(parseFieldInput(body)).toMatchObject({name:"초청 테스트",phone:"",memo:"",amount:"0"});
  for(const patch of [{seatIds:[seat,seat]},{name:" "},{phone:"abc"},{action:"WALK_IN",amount:"40000"},{action:"WALK_IN",confirmed:true,amount:"0"}])expect(()=>parseFieldInput({...body,...patch})).toThrow();
  expect(parseFieldInput({...body,action:"WALK_IN",confirmed:true,amount:"40000"})).toMatchObject({confirmed:true,amount:"40000"});
 });
 it.each([
 ["2027-02-11T14:59:59Z",false],["2027-02-11T15:00:00Z",true],
 ["2027-02-12T06:59:59Z",true],["2027-02-12T07:00:00Z",false],
 ["2027-02-12T07:00:01Z",false],["invalid",false]
 ])("matches KST window on client and server (%s)",(now,expected)=>{
  const starts="2027-02-12T07:00:00Z";
  expect(sameKstSalesDay(starts,now)).toBe(expected);
  expect(canWalkInToday(starts,now)).toBe(expected);
 });
});
