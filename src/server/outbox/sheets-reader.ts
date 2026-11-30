import { SETTLEMENT_SNAPSHOT_FIELDS } from "./settlement-snapshot";
import { isOrderNumber } from "../booking/order-number";
import type { Cell } from "./projection";

export const MIRROR_FIELDS = ["status","showSessionId","seatCount","totalAmount","holdExpiresAt","releasedSeats","paidAt","caseTypes","excessAmount","excessPath"] as const;
export const MIRROR_FIELDS_V2 = [...MIRROR_FIELDS,...SETTLEMENT_SNAPSHOT_FIELDS,"latestRefundCompletedAt"] as const;
export type MirrorSchema = "v1" | "v2";
export const mirrorFields = (schema: MirrorSchema = "v1") => schema === "v2" ? MIRROR_FIELDS_V2 : MIRROR_FIELDS;
export type MirrorField = typeof MIRROR_FIELDS_V2[number];
export interface SheetMirrorRow {
  orderNumber: string;
  version: bigint;
  fields: Partial<Record<MirrorField, Cell>>;
}
export interface SheetSnapshot {
  rows: SheetMirrorRow[];
  malformedRows: number;
}
/** Provisional logical column names, not an approved operational sheet schema.
 * Ignore extra columns; never include raw invalid cells in diagnostics. */
export function decodeSheetValues(values: unknown, schema: MirrorSchema = "v1"): SheetSnapshot {
  if (!Array.isArray(values) || !Array.isArray(values[0])) throw new Error("SHEET_HEADER_INVALID");
  const header: unknown[] = values[0];
  const fieldsForSchema = mirrorFields(schema);
  const keys = ["orderNumber","version",...fieldsForSchema];
  const index = new Map(keys.map(k => [k,header.indexOf(k)]));
  if (keys.some(k => index.get(k) === -1 || header.filter(x => x === k).length !== 1)) throw new Error("SHEET_HEADER_INVALID");
  const rows: SheetMirrorRow[] = [];
  let malformedRows = 0;
  for (const raw of values.slice(1)) {
    if (!Array.isArray(raw)) { malformedRows++; continue; }
    if (raw.every(v => v === "" || v == null)) continue;
    const number: unknown = raw[index.get("orderNumber")!];
    const version: unknown = raw[index.get("version")!];
    // Store version as a decimal TEXT cell, not a floating-point spreadsheet number.
    if (!isOrderNumber(number) || typeof version !== "string" || !/^[1-9][0-9]{0,18}$/.test(version) || BigInt(version) > BigInt("9223372036854775807")) {
      malformedRows++; continue;
    }
    const fields: SheetMirrorRow["fields"] = {};
    let valid = true;
    for (const k of fieldsForSchema) {
      const v: unknown = raw[index.get(k)!];
      if (v === "" || v == null) continue;
      if (["seatCount","totalAmount","releasedSeats","excessAmount",...SETTLEMENT_SNAPSHOT_FIELDS].includes(k)) {
        if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0) {valid=false;break;}
      } else if (typeof v !== "string" || v.length > 256) {valid=false;break;}
      fields[k] = v as Cell;
    }
    if (valid) rows.push({orderNumber:number,version:BigInt(version),fields});
    else malformedRows++;
  }
  return {rows,malformedRows};
}

/** Read-only Google Sheets Values API client. Token acquisition is injected.
 * No write method: values.update / append do not provide a conditional version CAS.
 * The configured range must cover the complete mirror including its header. */
export class GoogleSheetsReader {
  constructor(private readonly config:{spreadsheetId:string;range:string;timeoutMs:number;schema?:MirrorSchema},
    private readonly token:()=>Promise<string>, private readonly request:typeof fetch = fetch) {}
  async read(): Promise<SheetSnapshot> {
    const {spreadsheetId,range,timeoutMs}=this.config;
    if (!/^[A-Za-z0-9_-]+$/.test(spreadsheetId) || !range || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000) throw new Error("SHEET_CONFIG_INVALID");
    const url = new URL("https://sheets.googleapis.com/v4/spreadsheets/"+spreadsheetId+"/values/"+encodeURIComponent(range));
    url.searchParams.set("valueRenderOption","UNFORMATTED_VALUE");
    url.searchParams.set("majorDimension","ROWS");
    const accessToken=await this.token();
    if (!accessToken || /[\r\n]/.test(accessToken)) throw new Error("SHEET_AUTH_INVALID");
    let response:Response;
    try { response=await this.request(url,{headers:{Authorization:"Bearer "+accessToken},signal:AbortSignal.timeout(timeoutMs),redirect:"error"}); }
    catch { throw new Error("SHEET_READ_FAILED"); }
    if (!response.ok) throw new Error(response.status===429?"SHEET_RATE_LIMIT":"SHEET_READ_FAILED");
    let body:unknown;
    try {body=await response.json();} catch {throw new Error("SHEET_RESPONSE_INVALID");}
    if (!body || typeof body!=="object") throw new Error("SHEET_RESPONSE_INVALID");
    return decodeSheetValues((body as {values?:unknown}).values,this.config.schema);
  }
}
