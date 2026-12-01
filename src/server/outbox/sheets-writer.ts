import { createHash } from "node:crypto";
import { isOrderNumber } from "../booking/order-number";
import type { ApplyResult, MirrorAdapter } from "./adapter";
import type { Cell, OrderPatch } from "./projection";
import { decodeSheetValues, MIRROR_FIELDS, MIRROR_FIELDS_V2, mirrorFields, type MirrorSchema } from "./sheets-reader";

export const PILOT_HEADER = ["orderNumber", "version", ...MIRROR_FIELDS];
export const PILOT_HEADER_V2 = ["orderNumber", "version", ...MIRROR_FIELDS_V2];
const hash = (v: string) => createHash("sha256").update(v).digest("hex");
export type SlotRange = { sheetId: number; startRowIndex: number; endRowIndex: number; startColumnIndex: number; endColumnIndex: number };
export interface EventMarker { name: string; namedRangeId: string; range: SlotRange; }
export interface SlotSnapshot { header: unknown[]; row: unknown[]; markers: EventMarker[]; }
export interface AtomicSheetStore {
  readSlot(rowIndex: number): Promise<SlotSnapshot>;
  /** A batch must atomically reserve every unique marker and update the row. */
  writeSlot(rowIndex: number, row: Cell[], markers: EventMarker[]): Promise<void>;
}
export interface SheetPilotConfig { sheetId: number; firstSequence: bigint; rowCapacity: number; environment: "preview" | "test"; schema?: MirrorSchema; }
function sameRange(a: SlotRange, b: SlotRange): boolean {
  return Object.keys(b).every(k => a?.[k as keyof SlotRange] === b[k as keyof SlotRange]);
}
const eventName = (p: OrderPatch, version = p.version) => "nz_evt_" + hash(p.orderNumber + ":" + version);
function marker(s: SlotSnapshot, name: string, r: SlotRange, id?: string): EventMarker | undefined {
  const found = s.markers.filter(m => m.name === name);
  if (found.length > 1 || (found[0] && (!sameRange(found[0].range, r) || (id !== undefined && found[0].namedRangeId !== id))))
    throw new Error("SHEET_MARKER_CONFLICT");
  return found[0];
}
function slotMarker(p:OrderPatch,range:SlotRange):EventMarker{
  const i=range.startRowIndex;
  return {name:"nz_slot_"+range.sheetId+"_"+i,namedRangeId:"nz_"+hash("slot:"+range.sheetId+":"+i+":"+p.orderNumber),range};
}
function eventMarker(p:OrderPatch,range:SlotRange):EventMarker{
  return {name:eventName(p),namedRangeId:"nz_"+hash(JSON.stringify([p.orderNumber,p.version.toString(),Object.entries(p.fields).sort(([a],[b])=>a<b?-1:a>b?1:0)])),range};
}
/** Verify complete known history without writing. A row may reflect a known but
 * unacknowledged write, never an unknown version or a mismatched cumulative value. */
export function verifySlotHistory(s:SlotSnapshot,history:readonly {patch:OrderPatch;status:string}[],config:SheetPilotConfig):boolean{
  const schema=config.schema??"v1",header=schema==="v2"?PILOT_HEADER_V2:PILOT_HEADER;
  try{
    if(!history.length||history.length>100||s.header.length!==header.length||!header.every((h,i)=>h===s.header[i]))return false;
    const first=history[0].patch;
    for(let j=0;j<history.length;j++){
      const p=history[j].patch;validate(p,schema);
      if(p.version!==BigInt(j+1)||p.orderNumber!==first.orderNumber)return false;
    }
    const offset=BigInt(first.orderNumber.split("-")[2])-config.firstSequence;
    if(offset<BigInt(0)||offset>=BigInt(config.rowCapacity))return false;
    const i=Number(offset)+1,range={sheetId:config.sheetId,startRowIndex:i,endRowIndex:i+1,startColumnIndex:0,endColumnIndex:header.length};
    const slot=slotMarker(first,range),reserved=marker(s,slot.name,range,slot.namedRangeId);
    if(!s.row.some(v=>v!==""&&v!=null)){
      return !reserved&&history.every(({patch,status})=>!["SENT","SUPERSEDED"].includes(status)&&!marker(s,eventName(patch),range));
    }
    const decoded=decodeSheetValues([header,s.row],schema),row=decoded.rows[0];
    if(!reserved||decoded.malformedRows||!row||row.orderNumber!==first.orderNumber||row.version>BigInt(history.length))return false;
    const expected:Record<string,Cell>={};
    for(const {patch,status} of history){
      const e=eventMarker(patch,range),present=marker(s,e.name,range,e.namedRangeId);
      if(patch.version<=row.version){
        if(!present)return false;
        Object.assign(expected,patch.fields);
      }else if(present||["SENT","SUPERSEDED"].includes(status))return false;
    }
    const actual=row.fields as Record<string,Cell|undefined>;
    const keys=new Set([...Object.keys(expected),...Object.keys(actual)]);
    return [...keys].every(k=>(expected[k]===""?undefined:expected[k])===actual[k]);
  }catch{return false;}
}
function validate(p: OrderPatch, schema: MirrorSchema) {
  const fields = mirrorFields(schema), header = schema === "v2" ? PILOT_HEADER_V2 : PILOT_HEADER;
  if (!isOrderNumber(p.orderNumber) || typeof p.version !== "bigint" || p.version < BigInt(1) || p.version > BigInt("9223372036854775807") ||
      !p.fields || typeof p.fields !== "object" || Object.keys(p.fields).some(k => !(fields as readonly string[]).includes(k)))
    throw new Error("SHEET_PATCH_INVALID");
  if (Object.values(p.fields).some(v => typeof v !== "string" && typeof v !== "number")) throw new Error("SHEET_PATCH_INVALID");
  if (decodeSheetValues([header, [p.orderNumber, p.version.toString(), ...fields.map(k => p.fields[k] ?? "")]],schema).malformedRows !== 0)
    throw new Error("SHEET_PATCH_INVALID");
  if (typeof p.fields.status !== "string" || !["PENDING","PAYMENT_CONFIRMING","PAYMENT_UNKNOWN","REVIEW_REQUIRED","UNFULFILLED","PAID","CANCELED","EXPIRED","REFUNDED"].includes(p.fields.status))
    throw new Error("SHEET_PATCH_INVALID");
  if (p.version === BigInt(1) && (p.fields.status !== "PENDING" || typeof p.fields.showSessionId !== "string" ||
    !p.fields.showSessionId || typeof p.fields.seatCount !== "number" || typeof p.fields.totalAmount !== "number" || !p.fields.holdExpiresAt))
    throw new Error("SHEET_PATCH_INVALID");
}
/** Experimental fixed-slot delivery. Never enable on a production or human-editable grid.
 * Permanent marker uniqueness fences delayed old requests; it is not a provider CAS SLA. */
export class PilotGoogleSheetsAdapter implements MirrorAdapter {
  constructor(private readonly store: AtomicSheetStore, private readonly config: SheetPilotConfig) {
    if (!["preview","test"].includes(config.environment) || !Number.isSafeInteger(config.sheetId) || config.sheetId < 0 ||
      typeof config.firstSequence !== "bigint" || config.firstSequence < BigInt(1) || !Number.isInteger(config.rowCapacity) ||
      config.rowCapacity < 1 || config.rowCapacity > 100000) throw new Error("SHEET_PILOT_CONFIG_INVALID");
  }
  async apply(p: OrderPatch): Promise<ApplyResult> {
    const schema = this.config.schema ?? "v1";
    const header = schema === "v2" ? PILOT_HEADER_V2 : PILOT_HEADER;
    const fields = mirrorFields(schema);
    validate(p,schema);
    const offset = BigInt(p.orderNumber.split("-")[2]) - this.config.firstSequence;
    if (offset < BigInt(0) || offset >= BigInt(this.config.rowCapacity)) throw new Error("SHEET_SLOT_OUT_OF_RANGE");
    const i = Number(offset) + 1;
    const range: SlotRange = { sheetId: this.config.sheetId, startRowIndex: i, endRowIndex: i+1, startColumnIndex: 0, endColumnIndex: header.length };
    const slot=slotMarker(p,range);
    const event=eventMarker(p,range);
    const inspect = (s: SlotSnapshot): { outcome: ApplyResult | null; row: Cell[]; markers: EventMarker[] } => {
      if (s.header.length !== header.length || !header.every((h,j)=>h===s.header[j])) throw new Error("SHEET_HEADER_INVALID");
      const reserved = marker(s,slot.name,range,slot.namedRangeId);
      const applied = marker(s,event.name,range,event.namedRangeId);
      if (!s.row.some(v=>v!=="" && v!=null)) {
        if (reserved || applied) throw new Error("SHEET_MARKER_WITHOUT_ROW");
        if (p.version !== BigInt(1)) throw new Error("MIRROR_VERSION_GAP");
        return { outcome: null, row: [p.orderNumber,p.version.toString(),...fields.map(k=>p.fields[k]??"")], markers:[slot,event] };
      }
      const decoded = decodeSheetValues([header,s.row],schema);
      const row = decoded.rows[0];
      if (decoded.malformedRows || !row || row.orderNumber !== p.orderNumber || !reserved) throw new Error("SHEET_SLOT_CONFLICT");
      if (!marker(s,eventName(p,row.version),range)) throw new Error("SHEET_MARKER_MISSING");
      if (row.version >= p.version) {
        if (!applied) throw new Error("SHEET_MARKER_MISSING");
        if (row.version === p.version && Object.entries(p.fields).some(([k,v])=>(v===""?undefined:v)!==row.fields[k as keyof typeof row.fields]))
          throw new Error("MIRROR_VERSION_CONFLICT");
        return { outcome: row.version === p.version ? "DUPLICATE" : "SUPERSEDED", row:[], markers:[] };
      }
      if (applied || row.version + BigInt(1) !== p.version) throw new Error("MIRROR_VERSION_GAP");
      return { outcome:null,row:[p.orderNumber,p.version.toString(),...fields.map(k=>p.fields[k]??row.fields[k]??"")],markers:[event] };
    };
    const plan = inspect(await this.store.readSlot(i));
    if (plan.outcome) return plan.outcome;
    try { await this.store.writeSlot(i,plan.row,plan.markers); }
    catch {
      // Positive marker and row evidence only; no blind rewrite after an ambiguous response.
      const check = inspect(await this.store.readSlot(i));
      if (check.outcome) return check.outcome;
      throw new Error("SHEET_WRITE_UNCONFIRMED");
    }
    return "APPLIED";
  }
}
