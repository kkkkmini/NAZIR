import {describe,it,expect} from "vitest";
import {operationalEnvironment,consistencyEnabled,operationalDeliveryConfig} from "@/server/outbox/operational-config";
const env={VERCEL_ENV:"preview",VERCEL_GIT_COMMIT_REF:"claude/nazir-integration",NAZIR_RUNTIME_ENV:"test",
  NAZIR_INTERNAL_CONSISTENCY_ENABLED:"true",NAZIR_SHEETS_OP_ENABLED:"true",DATABASE_URL:"postgresql://u:p@localhost:5432/isolated_test",
  NAZIR_SHEETS_OP_APPROVED_DB_HOST:"localhost",NAZIR_SHEETS_OP_APPROVED_DB_NAME:"isolated_test",NAZIR_SHEETS_OP_ORDER_ID:"12345678-1234-1234-1234-123456789012",
  NAZIR_SHEETS_OP_SPREADSHEET_ID:"separate_v2",NAZIR_SHEETS_OP_APPROVED_SPREADSHEET_ID:"separate_v2",NAZIR_SHEETS_OP_TAB_ID:"12",NAZIR_SHEETS_OP_ROW_CAPACITY:"100",NAZIR_SHEETS_OP_FIRST_SEQUENCE:"1",GOOGLE_SHEETS_CLIENT_EMAIL:"test@example.iam.gserviceaccount.com",GOOGLE_SHEETS_PRIVATE_KEY:"test-only"};
describe("operational jobs activation",()=>{
  it("only explicit integration test preview enables scoped v2 delivery",()=>{
    expect(operationalDeliveryConfig(env)).toMatchObject({schema:"v2",environment:"preview",sheetName:"OrdersV2",rowCapacity:100});
    expect(operationalDeliveryConfig({...env,NAZIR_SHEETS_OP_ENABLED:"false"})).toBeNull();
    expect(operationalDeliveryConfig({...env,VERCEL_GIT_COMMIT_REF:"other"})).toBeNull();
    expect(operationalDeliveryConfig({...env,NAZIR_RUNTIME_ENV:"staging"})).toBeNull();
    expect(operationalDeliveryConfig({...env,VERCEL_ENV:"production"})).toBeNull();
    expect(operationalDeliveryConfig({...env,NAZIR_SHEETS_PILOT_WRITE_ENABLED:"true"})).toBeNull();
  });
  it("rejects unapproved database, spreadsheet and order reuse",()=>{
    expect(()=>operationalDeliveryConfig({...env,NAZIR_SHEETS_OP_APPROVED_DB_NAME:"wrong_test"})).toThrow();
    expect(()=>operationalDeliveryConfig({...env,NAZIR_SHEETS_OP_APPROVED_SPREADSHEET_ID:"other"})).toThrow();
    expect(()=>operationalDeliveryConfig({...env,GOOGLE_SHEETS_SPREADSHEET_ID:"separate_v2"})).toThrow();
    expect(()=>operationalDeliveryConfig({...env,NAZIR_SHEETS_PILOT_ORDER_ID:env.NAZIR_SHEETS_OP_ORDER_ID})).toThrow();
  });
  it("consistency defaults off and forbids production/unknown environments",()=>{
    expect(consistencyEnabled(env)).toBe(true);
    expect(consistencyEnabled({NAZIR_RUNTIME_ENV:"test"})).toBe(false);
    expect(consistencyEnabled({...env,VERCEL_ENV:"production"})).toBe(false);
    expect(operationalEnvironment({})).toBe("production");
  });
});
