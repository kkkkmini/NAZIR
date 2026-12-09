import {describe,it,expect} from "vitest";
import {operationalEnvironment,consistencyEnabled,operationalDeliveryConfig,manualTransferDeliveryConfig} from "@/server/outbox/operational-config";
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

it("isolates the candidate and preserves strict admin MFA and private Sheets delivery", async () => {
  const { resolveAdminAccess } = await import("@/server/admin/auth-access");
  const rehearsal = {
    ...env,
    VERCEL_GIT_COMMIT_REF: "track-f/protected-rehearsal-candidate",
    NAZIR_PROTECTED_REHEARSAL_ENABLED: "true",
    NAZIR_ADMIN_STRICT_MFA: "true",
    DATABASE_URL: "postgresql://nazir_ops_runtime:fixture@ep-ancient-queen-bizybgt6.c-5.ap-southeast-1.aws.neon.tech/nazir_ops_preview_test",
  };
  expect(resolveAdminAccess(rehearsal, true)).toBe("MFA_REQUIRED");
  expect(resolveAdminAccess({...rehearsal, NAZIR_ADMIN_STRICT_MFA:"false"}, true)).toBe(false);
  expect(resolveAdminAccess({...rehearsal, NAZIR_PROTECTED_REHEARSAL_ENABLED:"false"}, true)).toBe(false);
  expect(resolveAdminAccess({...rehearsal, DATABASE_URL:env.DATABASE_URL}, true)).toBe(false);
  expect(resolveAdminAccess({...rehearsal, DATABASE_URL:rehearsal.DATABASE_URL.replace("nazir_ops_runtime", "nazir_ops_staging_owner")}, true)).toBe(false);
  expect(operationalDeliveryConfig(rehearsal)).toBeNull();
});

it("manual transfer Sheets uses only an explicitly separate isolated target and credentials",()=>{
 const m={...env,VERCEL_GIT_COMMIT_REF:"track-f/manual-transfer-launch",NAZIR_MANUAL_TRANSFER_DEV_ENABLED:"true",PAYMENT_PROVIDER:"manual_transfer",IDENTITY_PROVIDER:"kakao",DATABASE_URL:"postgresql://nazir_transfer_runtime:fixture@ep-wispy-sky-biuik48v.c-5.ap-southeast-1.aws.neon.tech/nazir_manual_transfer_test",NAZIR_SHEETS_OP_ENABLED:"false",NAZIR_TRANSFER_SHEETS_ENABLED:"true",NAZIR_TRANSFER_SHEETS_ORDER_ID:"22345678-1234-1234-1234-123456789012",NAZIR_TRANSFER_SHEETS_SPREADSHEET_ID:"manual_separate",NAZIR_TRANSFER_SHEETS_APPROVED_SPREADSHEET_ID:"manual_separate",NAZIR_TRANSFER_SHEETS_TAB_ID:"22",NAZIR_TRANSFER_SHEETS_ROW_CAPACITY:"2000",NAZIR_TRANSFER_SHEETS_FIRST_SEQUENCE:"1",NAZIR_TRANSFER_SHEETS_CLIENT_EMAIL:"manual@example.iam.gserviceaccount.com",NAZIR_TRANSFER_SHEETS_PRIVATE_KEY:"manual-test"};
 expect(operationalDeliveryConfig(m)).toMatchObject({sheetName:"ManualOrdersV2",schema:"v2",clientEmail:m.NAZIR_TRANSFER_SHEETS_CLIENT_EMAIL});
 expect(manualTransferDeliveryConfig({...m,VERCEL_ENV:"production"})).toBeNull();
 expect(operationalDeliveryConfig({...m,NAZIR_TRANSFER_SHEETS_ENABLED:"false"})).toBeNull();
 expect(operationalDeliveryConfig({...m,NAZIR_SHEETS_OP_ENABLED:"true"})).toBeNull();
 expect(()=>operationalDeliveryConfig({...m,NAZIR_TRANSFER_SHEETS_PRIVATE_KEY:undefined})).toThrow();
 expect(()=>operationalDeliveryConfig({...m,NAZIR_TRANSFER_SHEETS_SPREADSHEET_ID:env.NAZIR_SHEETS_OP_SPREADSHEET_ID,NAZIR_TRANSFER_SHEETS_APPROVED_SPREADSHEET_ID:env.NAZIR_SHEETS_OP_SPREADSHEET_ID})).toThrow();
});

it("manual preview can explicitly reuse only the verified existing preview service account",()=>{
 const account="nazir-sheets-preview@nazir-2027.iam.gserviceaccount.com";
 const m={...env,VERCEL_GIT_COMMIT_REF:"track-f/manual-transfer-launch",NAZIR_MANUAL_TRANSFER_DEV_ENABLED:"true",PAYMENT_PROVIDER:"manual_transfer",IDENTITY_PROVIDER:"kakao",DATABASE_URL:"postgresql://nazir_transfer_runtime:fixture@ep-wispy-sky-biuik48v.c-5.ap-southeast-1.aws.neon.tech/nazir_manual_transfer_test",NAZIR_SHEETS_OP_ENABLED:"false",NAZIR_TRANSFER_SHEETS_ENABLED:"true",NAZIR_TRANSFER_SHEETS_ORDER_ID:"22345678-1234-1234-1234-123456789012",NAZIR_TRANSFER_SHEETS_SPREADSHEET_ID:"manual_separate",NAZIR_TRANSFER_SHEETS_APPROVED_SPREADSHEET_ID:"manual_separate",NAZIR_TRANSFER_SHEETS_TAB_ID:"0",NAZIR_TRANSFER_SHEETS_ROW_CAPACITY:"2000",NAZIR_TRANSFER_SHEETS_FIRST_SEQUENCE:"1",NAZIR_TRANSFER_SHEETS_CLIENT_EMAIL:account,GOOGLE_SHEETS_CLIENT_EMAIL:account,GOOGLE_SHEETS_PRIVATE_KEY:"fixture-only",NAZIR_TRANSFER_SHEETS_REUSE_PREVIEW_CREDENTIALS:"true"};
 expect(manualTransferDeliveryConfig(m)).toMatchObject({clientEmail:account,privateKey:"fixture-only",sheetId:0});
 expect(()=>manualTransferDeliveryConfig({...m,GOOGLE_SHEETS_CLIENT_EMAIL:"other@example.iam.gserviceaccount.com"})).toThrow();
 expect(()=>manualTransferDeliveryConfig({...m,NAZIR_TRANSFER_SHEETS_PRIVATE_KEY:"ambiguous"})).toThrow();
 expect(()=>manualTransferDeliveryConfig({...m,NAZIR_TRANSFER_SHEETS_REUSE_PREVIEW_CREDENTIALS:"false"})).toThrow();
 expect(manualTransferDeliveryConfig({...m,VERCEL_ENV:"production"})).toBeNull();
});
