import {describe,it,expect} from "vitest";
import {buildEmergencyBatch,emergencySheetsConfig} from "../../../src/server/outbox/emergency-sheets";
import {readEmergencySnapshot} from "../../../src/server/outbox/emergency-snapshot";
import type {SqlExecutor} from "../../../src/server/db/sql";
describe("emergency sheets",()=>{
 it("creates new generation and uses literal text rather than formulas",()=>{
  const b=buildEmergencyBatch({asOf:"2026-12-13T12:00:00.000Z",tabs:[{name:"예매 목록",rows:[["이름"],["=IMPORTDATA(123)"]]}]},"012345abcdef",[12]);
  expect(b.tabs[0].title).toBe("20261213120000-012345abcdef 예매 목록");
  expect(JSON.stringify(b.requests)).toContain('"stringValue":"=IMPORTDATA(123)"');
  expect(JSON.stringify(b.requests)).not.toContain("formulaValue");
 });
 it("defaults disabled including production",()=>expect(emergencySheetsConfig({VERCEL_ENV:"production",NAZIR_EMERGENCY_SHEETS_TEST_ENABLED:"true"})).toBeNull());
 it("requests a single scoped SQL snapshot with no contact extraction by default",async()=>{
  const tx:SqlExecutor=async<T>(sql:string,args:unknown[])=>{expect(sql).toContain("statement_timestamp()");expect(sql).not.toMatch(/reference_hash|qr_token_hash|refund_destination_encrypted/);expect(args).toEqual(["show",false]);return [{asOf:new Date("2026-12-13T12:00:00Z"),showExists:true,orders:[],seats:[],items:[],receipts:[],refunds:[],audit:[]}] as T[];};
  expect((await readEmergencySnapshot(tx,"show",null)).tabs.length).toBe(7);
 });
});
