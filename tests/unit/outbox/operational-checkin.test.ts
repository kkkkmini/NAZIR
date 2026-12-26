import {describe,expect,it} from "vitest";
import {CHECKIN_SHEET_ID,CHECKIN_SHEET_TITLE,checkinAppendRequest} from "../../../src/server/outbox/operational-checkin";
import type {BackupTab} from "../../../src/server/outbox/operational-backup";

const grid={sheetId:CHECKIN_SHEET_ID,title:CHECKIN_SHEET_TITLE,gridProperties:{rowCount:20006,columnCount:10}};
const date="2027-02-12 16:00:00",seat="A열 1번";
const fixture=(order:string,status="SOLD"):BackupTab[]=>[{name:"좌석 현황",rows:[["공연","좌석","상태","예매번호"],[date,seat,status,order]]}];
describe("append-only admission roster",()=>{
 it("creates a checkbox and immutable booking identity, never a customer literal",()=>{
  const request=checkinAppendRequest(fixture("NZ-001"),grid,[]);
  expect(request?.appendCells.sheetId).toBe(CHECKIN_SHEET_ID);
  expect(request?.appendCells.rows[0].values.slice(1,5)).toEqual([
   {userEnteredValue:{boolValue:false},dataValidation:{condition:{type:"BOOLEAN"},strict:true}},
   {userEnteredValue:{stringValue:date}},{userEnteredValue:{stringValue:seat}},{userEnteredValue:{stringValue:"NZ-001"}}
  ]);
  expect(JSON.stringify(request)).toContain("재확인");
 });
 it("does not rewrite a prior check or re-add an existing booking",()=>{
  expect(checkinAppendRequest(fixture("NZ-001"),grid,[[date,seat,"NZ-001"]])).toBeNull();
  expect(checkinAppendRequest(fixture("NZ-001","AVAILABLE"),grid,[[date,seat,"NZ-001"]])).toBeNull();
 });
 it("a resold seat creates a NEW unchecked row, leaving the previous key untouched",()=>{
  const r=checkinAppendRequest(fixture("NZ-002"),grid,[[date,seat,"NZ-001"]]);
  expect(r?.appendCells.rows).toHaveLength(1);
  expect(r?.appendCells.rows[0].values[4]).toEqual({userEnteredValue:{stringValue:"NZ-002"}});
  expect(JSON.stringify(r)).not.toContain("NZ-001");
 });
 it("fails closed for malformed, duplicate or unexpected grids",()=>{
  expect(()=>checkinAppendRequest(fixture("NZ-1"),grid,[[date,seat]])).toThrow("CHECKIN_KEY_INVALID");
  expect(()=>checkinAppendRequest(fixture("NZ-1"),grid,[[date,seat,"NZ-1"],[date,seat,"NZ-1"]])).toThrow("CHECKIN_DUPLICATE_KEY");
  expect(()=>checkinAppendRequest(fixture("NZ-1"),{...grid,sheetId:1},[])).toThrow("CHECKIN_GRID_INVALID");
 });
});
