import {describe,expect,it,vi} from "vitest";
import {privateTestTarget,approvedSheetTarget} from "../../src/server/ops/private-target";
import {isolatedAlertPort} from "../../src/server/jobs/alert-http-port";

const db={NAZIR_RUNTIME_ENV:"test",NAZIR_PRIVATE_OPS_ENABLED:"true",DATABASE_URL_UNPOOLED:"postgresql://user:password@ep-test.neon.tech/nazir_pilot_test",NAZIR_PRIVATE_OPS_DB_HOST:"ep-test.neon.tech",NAZIR_PRIVATE_OPS_DB_NAME:"nazir_pilot_test"};
const sheet={GOOGLE_SHEETS_SPREADSHEET_ID:"synthetic-sheet",NAZIR_PRIVATE_OPS_APPROVED_SHEET_ID:"synthetic-sheet",GOOGLE_SHEETS_CLIENT_EMAIL:"test@example.invalid",NAZIR_PRIVATE_OPS_APPROVED_SHEET_EMAIL:"test@example.invalid",GOOGLE_SHEETS_PRIVATE_KEY:"fake",NAZIR_PRIVATE_OPS_SHEET_TAB_ID:"42",NAZIR_PRIVATE_OPS_SHEET_CAPACITY:"999",NAZIR_PRIVATE_OPS_SHEET_FIRST_SEQUENCE:"1",NAZIR_PRIVATE_OPS_ORDER_ID:"00000000-0000-4000-8000-000000000001"};
const alert={NAZIR_RUNTIME_ENV:"test",NAZIR_TEST_ALERT_HTTP_ENABLED:"true",NAZIR_TEST_ALERT_ENDPOINT:"https://receiver.example.invalid/alerts",NAZIR_TEST_ALERT_APPROVED_ENDPOINT:"https://receiver.example.invalid/alerts",NAZIR_TEST_ALERT_SECRET:"a".repeat(32)};
const message={id:"alert",code:"JOB_UNHEALTHY" as const,severity:"WARN" as const,createdAt:"2026-12-02T00:00:00.000Z"};
describe("isolated private ops",()=>{
 it("accepts exactly the approved direct test target",()=>expect(privateTestTarget(db).database).toBe("nazir_pilot_test"));
 it.each([{NAZIR_RUNTIME_ENV:"production"},{VERCEL_ENV:"production"},{NAZIR_PRIVATE_OPS_ENABLED:"false"},{NAZIR_PRIVATE_OPS_DB_NAME:"other_test"},{NAZIR_PRIVATE_OPS_DB_HOST:"other"},{DATABASE_URL_UNPOOLED:"postgresql://user:password@ep-test-pooler.neon.tech/nazir_pilot_test",NAZIR_PRIVATE_OPS_DB_HOST:"ep-test-pooler.neon.tech"}])("rejects unsafe DB override %j",override=>expect(()=>privateTestTarget({...db,...override})).toThrow());
 it.each(["nazir_step9_test","nazir_preview_test"])("refuses reserved shared or original DB %s",database=>expect(()=>privateTestTarget({...db,DATABASE_URL_UNPOOLED:"postgresql://user:password@ep-test.neon.tech/"+database,NAZIR_PRIVATE_OPS_DB_NAME:database})).toThrow());
 it("validates approved sheet and identity",()=>expect(approvedSheetTarget(sheet).rowCapacity).toBe(999));
 it.each([{NAZIR_PRIVATE_OPS_APPROVED_SHEET_ID:"other"},{NAZIR_PRIVATE_OPS_APPROVED_SHEET_EMAIL:"other"},{NAZIR_PRIVATE_OPS_SHEET_CAPACITY:"0"},{NAZIR_PRIVATE_OPS_ORDER_ID:"bad"}])("rejects unsafe sheet override %j",override=>expect(()=>approvedSheetTarget({...sheet,...override})).toThrow());
 it.each([{NAZIR_RUNTIME_ENV:"production"},{VERCEL_ENV:"production"},{NAZIR_TEST_ALERT_HTTP_ENABLED:"false"},{NAZIR_TEST_ALERT_ENDPOINT:"https://other.example.invalid/"},{NAZIR_TEST_ALERT_ENDPOINT:"http://receiver.example.invalid/",NAZIR_TEST_ALERT_APPROVED_ENDPOINT:"http://receiver.example.invalid/"},{NAZIR_TEST_ALERT_SECRET:"short"}])("rejects unsafe alert override %j",override=>expect(()=>isolatedAlertPort({...alert,...override})).toThrow());
 it("sends only the allowed fields and requires exact acknowledgement",async()=>{
  const request=vi.fn<typeof fetch>().mockResolvedValue(Response.json({acknowledgedId:"alert"}));
  const signal=new AbortController().signal;
  await expect(isolatedAlertPort(alert,request).send(message,"nazir-alert:alert",signal)).resolves.toEqual({acknowledgedId:"alert"});
  expect(request).toHaveBeenCalledWith(alert.NAZIR_TEST_ALERT_ENDPOINT,expect.objectContaining({method:"POST",redirect:"error",signal,body:JSON.stringify(message),headers:expect.objectContaining({"Idempotency-Key":"nazir-alert:alert"})}));
 });
 it.each([new Response(null,{status:503}),Response.json({acknowledgedId:"other"}),Response.json({})])("rejects bad response",async response=>{
  const request=vi.fn<typeof fetch>().mockResolvedValue(response);
  await expect(isolatedAlertPort(alert,request).send(message,"nazir-alert:alert",new AbortController().signal)).rejects.toThrow("TEST_ALERT_DELIVERY_FAILED");
 });
 it("never calls receiver with mismatched key",async()=>{
  const request=vi.fn<typeof fetch>();
  await expect(isolatedAlertPort(alert,request).send(message,"wrong",new AbortController().signal)).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
 });
});
