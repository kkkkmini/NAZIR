import {describe,it,expect} from "vitest";
import {projectOrderEvent} from "../../../src/server/outbox/projection";
import {PILOT_HEADER,PILOT_HEADER_V2} from "../../../src/server/outbox/sheets-writer";
import {decodeSheetValues} from "../../../src/server/outbox/sheets-reader";
import {MockMirrorAdapter} from "../../../src/server/outbox/adapter";
const orderNumber="NZ-202611-000001";
const initial={orderNumber,status:"PENDING",showSessionId:"12345678-1234-1234-1234-123456789012",seatCount:2,totalAmount:200,holdExpiresAt:"2026-11-30T00:07:00.000Z"};
const refund={schemaVersion:2,orderNumber,status:"PAID",originalSeatCount:2,refundedSeatCount:1,validTicketCount:1,originalAmount:200,primaryApproved:200,primaryRefunded:100,primaryRemaining:100,excessApproved:0,excessRefunded:0,latestRefundCompletedAt:"2026-11-30T00:08:00.000Z"};
describe("F04 v2 settlement projection",()=>{
 it("applies absolute refund state idempotently and never forwards private fields",async()=>{
  const m=new MockMirrorAdapter();await m.apply(projectOrderEvent("ORDER_CREATED",BigInt(1),initial));
  const patch=projectOrderEvent("REFUND_COMPLETED",BigInt(2),{...refund,refundId:"private",phone:"private"});
  expect(await m.apply(patch)).toBe("APPLIED");expect(await m.apply(patch)).toBe("DUPLICATE");
  expect(m.read(orderNumber)?.fields).toMatchObject({seatCount:2,totalAmount:200,primaryRefunded:100,validTicketCount:1});
  expect(patch.fields).not.toHaveProperty("refundId");expect(patch.fields).not.toHaveProperty("phone");
  const row=PILOT_HEADER_V2.map(k=>k==="orderNumber"?orderNumber:k==="version"?"2":patch.fields[k]??"");
  expect(decodeSheetValues([PILOT_HEADER_V2,row],"v2").rows[0].fields).toMatchObject(patch.fields);
 });
 it("keeps legacy header separate and refuses mixed schema",()=>{
  expect(PILOT_HEADER).toHaveLength(12);expect(PILOT_HEADER_V2).toHaveLength(22);
  expect(()=>decodeSheetValues([PILOT_HEADER],"v2")).toThrow("SHEET_HEADER_INVALID");
 });
 it("rejects unverified refund and invalid review-release status",()=>{
  expect(()=>projectOrderEvent("REFUND_COMPLETED",BigInt(2),{...refund,latestRefundCompletedAt:null})).toThrow("INVALID_OUTBOX_EVENT");
  expect(()=>projectOrderEvent("REVIEW_SEATS_RELEASED",BigInt(2),refund)).toThrow("INVALID_OUTBOX_EVENT");
 });
});
