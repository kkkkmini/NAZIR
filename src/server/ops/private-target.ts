import { assertDatabaseMatchesEnv } from "../config/database-config";

type Env=Record<string,string|undefined>;
/** Explicit opt-in plus exact isolated DB name, host and mode; never accepts a production deployment. */
export function privateTestTarget(env:Env) {
  if(env.NAZIR_RUNTIME_ENV!=="test" || env.NAZIR_PRIVATE_OPS_ENABLED!=="true" || env.VERCEL_ENV==="production") throw new Error("PRIVATE_OPS_DISABLED");
  const raw=env.DATABASE_URL_UNPOOLED;
  const info=assertDatabaseMatchesEnv("test",raw,"DATABASE_URL_UNPOOLED");
  if(!raw || !env.NAZIR_PRIVATE_OPS_DB_HOST || !env.NAZIR_PRIVATE_OPS_DB_NAME ||
    info.host!==env.NAZIR_PRIVATE_OPS_DB_HOST || info.database!==env.NAZIR_PRIVATE_OPS_DB_NAME ||
    info.host.split(".")[0].endsWith("-pooler") || ["nazir_step9_test","nazir_preview_test"].includes(info.database.toLowerCase())) throw new Error("PRIVATE_OPS_TARGET_INVALID");
  return {url:raw,database:info.database};
}

export function approvedSheetTarget(env:Env) {
  const spreadsheetId=env.GOOGLE_SHEETS_SPREADSHEET_ID;
  const clientEmail=env.GOOGLE_SHEETS_CLIENT_EMAIL;
  const privateKey=env.GOOGLE_SHEETS_PRIVATE_KEY;
  const tab=env.NAZIR_PRIVATE_OPS_SHEET_TAB_ID??"";
  const capacity=env.NAZIR_PRIVATE_OPS_SHEET_CAPACITY??"";
  const first=env.NAZIR_PRIVATE_OPS_SHEET_FIRST_SEQUENCE??"";
  const orderId=env.NAZIR_PRIVATE_OPS_ORDER_ID??"";
  if(!spreadsheetId || !/^[A-Za-z0-9_-]+$/.test(spreadsheetId) || spreadsheetId!==env.NAZIR_PRIVATE_OPS_APPROVED_SHEET_ID ||
    !clientEmail || clientEmail!==env.NAZIR_PRIVATE_OPS_APPROVED_SHEET_EMAIL || !privateKey ||
    !/^\d{1,10}$/.test(tab) || !/^[1-9]\d{0,4}$/.test(capacity) || !/^[1-9]\d{0,17}$/.test(first) ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(orderId)) throw new Error("PRIVATE_SHEET_TARGET_INVALID");
  return {spreadsheetId,clientEmail,privateKey,sheetId:Number(tab),rowCapacity:Number(capacity),firstSequence:BigInt(first),orderId,sheetName:"Orders",timeoutMs:5000,environment:"test" as const};
}
