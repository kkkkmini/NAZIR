import {manualTransferPreviewAllowed} from "../config/manual-transfer-preview";
/** Separate execution gates. No default-on behavior, no Production or staging activation.
 * The V2 delivery adapter remains experimental: require a specifically approved synthetic order
 * and a different spreadsheet from the legacy pilot.
 */
import {assertDatabaseMatchesEnv} from "../config/database-config";
import {rehearsalOperationsAllowed} from "../config/rehearsal-preview";
const INTEGRATION_BRANCH = "claude/nazir-integration";
type Env=Record<string,string|undefined>;
export function operationalEnvironment(env:Env):"local"|"test"|"preview"|"production"{
  if(env.VERCEL_ENV==="production")return "production";
  if(env.VERCEL_ENV==="preview")return env.NAZIR_RUNTIME_ENV==="test" &&
    (env.VERCEL_GIT_COMMIT_REF===INTEGRATION_BRANCH || rehearsalOperationsAllowed(env) || manualTransferPreviewAllowed(env))?"preview":"production";
  if(env.VERCEL_ENV)return "production";
  return env.NAZIR_RUNTIME_ENV==="local"||env.NAZIR_RUNTIME_ENV==="test"?env.NAZIR_RUNTIME_ENV:"production";
}
export function consistencyEnabled(env:Env):boolean{
  return operationalEnvironment(env)!=="production"&&env.NAZIR_INTERNAL_CONSISTENCY_ENABLED==="true";
}
export function operationalDeliveryConfig(env:Env){
  if(manualTransferPreviewAllowed(env))return manualTransferDeliveryConfig(env);
  if(operationalEnvironment(env)!=="preview"||env.VERCEL_GIT_COMMIT_REF!==INTEGRATION_BRANCH||env.NAZIR_SHEETS_OP_ENABLED!=="true"||env.NAZIR_SHEETS_PILOT_WRITE_ENABLED==="true")return null;
  const db=assertDatabaseMatchesEnv("test",env.DATABASE_URL);
  const orderId=env.NAZIR_SHEETS_OP_ORDER_ID??"";
  const spreadsheetId=env.NAZIR_SHEETS_OP_SPREADSHEET_ID??"";
  const sheetId=env.NAZIR_SHEETS_OP_TAB_ID??"";
  const capacity=env.NAZIR_SHEETS_OP_ROW_CAPACITY??"";
  const sequence=env.NAZIR_SHEETS_OP_FIRST_SEQUENCE??"";
  const clientEmail=env.GOOGLE_SHEETS_CLIENT_EMAIL,privateKey=env.GOOGLE_SHEETS_PRIVATE_KEY;
  if(db.host!==env.NAZIR_SHEETS_OP_APPROVED_DB_HOST||db.database!==env.NAZIR_SHEETS_OP_APPROVED_DB_NAME||
    !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(orderId)||orderId===env.NAZIR_SHEETS_PILOT_ORDER_ID||
    !/^[A-Za-z0-9_-]+$/.test(spreadsheetId)||spreadsheetId!==env.NAZIR_SHEETS_OP_APPROVED_SPREADSHEET_ID||
    spreadsheetId===env.GOOGLE_SHEETS_SPREADSHEET_ID||spreadsheetId===env.NAZIR_SHEETS_PILOT_APPROVED_SPREADSHEET_ID||
    !/^\d{1,15}$/.test(sheetId)||!/^\d{1,6}$/.test(capacity)||Number(capacity)<1||Number(capacity)>100000||
    !/^[1-9]\d{0,17}$/.test(sequence)||!clientEmail||!privateKey)throw new Error("SHEETS_OP_TARGET_INVALID");
  return {orderId,dbName:db.database,spreadsheetId,sheetId:Number(sheetId),sheetName:"OrdersV2",rowCapacity:Number(capacity),firstSequence:BigInt(sequence),clientEmail,privateKey,timeoutMs:5000,schema:"v2" as const,environment:"preview" as const};
}

/** Manual Preview must never inherit old integration target or credentials. One explicitly approved
 * synthetic manual order in a separate non-human-editable v2 tab. No general production delivery. */
export function manualTransferDeliveryConfig(env:Env){
 if(!manualTransferPreviewAllowed(env)||env.NAZIR_TRANSFER_SHEETS_ENABLED!=="true"||env.NAZIR_SHEETS_PILOT_WRITE_ENABLED==="true"||env.NAZIR_SHEETS_OP_ENABLED==="true")return null;
 const db=assertDatabaseMatchesEnv("test",env.DATABASE_URL);
 const orderId=env.NAZIR_TRANSFER_SHEETS_ORDER_ID??"",spreadsheetId=env.NAZIR_TRANSFER_SHEETS_SPREADSHEET_ID??"",tab=env.NAZIR_TRANSFER_SHEETS_TAB_ID??"",cap=env.NAZIR_TRANSFER_SHEETS_ROW_CAPACITY??"",seq=env.NAZIR_TRANSFER_SHEETS_FIRST_SEQUENCE??"";
 const clientEmail=env.NAZIR_TRANSFER_SHEETS_CLIENT_EMAIL;
 // Explicit reuse of the already-authorized preview-only service account, not a
 // fallback to an arbitrary inherited credential. Google token exchange independently
 // verifies that the key belongs to the exact asserted account.
 const reuse=env.NAZIR_TRANSFER_SHEETS_REUSE_PREVIEW_CREDENTIALS==="true";
 const approvedPreviewAccount="nazir-sheets-preview@nazir-2027.iam.gserviceaccount.com";
 if(reuse&&(clientEmail!==approvedPreviewAccount||env.GOOGLE_SHEETS_CLIENT_EMAIL!==approvedPreviewAccount||env.NAZIR_TRANSFER_SHEETS_PRIVATE_KEY))throw Error("TRANSFER_SHEETS_CREDENTIAL_MISMATCH");
 const privateKey=reuse?env.GOOGLE_SHEETS_PRIVATE_KEY:env.NAZIR_TRANSFER_SHEETS_PRIVATE_KEY;
 if(!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(orderId)||orderId===env.NAZIR_SHEETS_OP_ORDER_ID||orderId===env.NAZIR_SHEETS_PILOT_ORDER_ID||
 !/^[A-Za-z0-9_-]+$/.test(spreadsheetId)||spreadsheetId!==env.NAZIR_TRANSFER_SHEETS_APPROVED_SPREADSHEET_ID||[env.GOOGLE_SHEETS_SPREADSHEET_ID,env.NAZIR_SHEETS_PILOT_APPROVED_SPREADSHEET_ID,env.NAZIR_SHEETS_OP_APPROVED_SPREADSHEET_ID,env.NAZIR_SHEETS_OP_SPREADSHEET_ID].includes(spreadsheetId)||
 !/^\d{1,15}$/.test(tab)||!Number.isSafeInteger(Number(tab))||!/^\d{1,6}$/.test(cap)||Number(cap)<1||Number(cap)>100000||!/^[1-9]\d{0,17}$/.test(seq)||!clientEmail||!privateKey)throw Error("TRANSFER_SHEETS_TARGET_INVALID");
 return {orderId,dbName:db.database,spreadsheetId,sheetId:Number(tab),sheetName:"ManualOrdersV2",rowCapacity:Number(cap),firstSequence:BigInt(seq),clientEmail,privateKey,timeoutMs:5000,schema:"v2" as const,environment:"preview" as const};
}
