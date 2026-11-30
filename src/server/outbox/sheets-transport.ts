import { PILOT_HEADER, PILOT_HEADER_V2 } from "./sheets-writer";
import type { MirrorSchema } from "./sheets-reader";
import type { GoogleTokenSource } from "./google-service-auth";
import type { AtomicSheetStore, EventMarker, SlotSnapshot, SlotRange } from "./sheets-writer";
import type { Cell } from "./projection";
interface Config { spreadsheetId:string; sheetId:number; sheetName:string; rowCapacity:number; timeoutMs:number; schema?:MirrorSchema; }
type Obj = Record<string,unknown>;
function obj(v:unknown):Obj { if(!v || typeof v!=="object" || Array.isArray(v)) throw new Error("SHEET_RESPONSE_INVALID"); return v as Obj; }
function arr(v:unknown):unknown[] { if(v===undefined)return []; if(!Array.isArray(v))throw new Error("SHEET_RESPONSE_INVALID"); return v; }
function extractRow(block:Obj|undefined):unknown[] {
  if(!block)return [];
  const rows=arr(block.rowData);
  if(rows.length>1)throw new Error("SHEET_RESPONSE_INVALID");
  if(!rows.length)return [];
  return arr(obj(rows[0]).values).map(cell=>{
    const raw=obj(cell).userEnteredValue;
    if(raw===undefined)return "";
    const v=obj(raw);
    if(typeof v.stringValue==="string")return v.stringValue;
    if(typeof v.numberValue==="number")return v.numberValue;
    throw new Error("SHEET_CELL_TYPE_INVALID");
  });
}
/** Actual REST calls, but no live configuration or route in this change. */
export class GoogleSheetsAtomicTransport implements AtomicSheetStore {
  private readonly endpoint:string;
  private readonly columns:number;
  private readonly lastColumn:string;
  constructor(private readonly cfg:Config,private readonly auth:GoogleTokenSource,private readonly request:typeof fetch=fetch){
    if(!/^[A-Za-z0-9_-]+$/.test(cfg.spreadsheetId)||!Number.isSafeInteger(cfg.sheetId)||cfg.sheetId<0||!cfg.sheetName||
      !Number.isInteger(cfg.rowCapacity)||cfg.rowCapacity<1||cfg.rowCapacity>100000||!Number.isInteger(cfg.timeoutMs)||cfg.timeoutMs<1||cfg.timeoutMs>120000)throw new Error("SHEET_TRANSPORT_CONFIG_INVALID");
    this.columns=cfg.schema==="v2"?PILOT_HEADER_V2.length:PILOT_HEADER.length;
    this.lastColumn=String.fromCharCode(64+this.columns);
    this.endpoint="https://sheets.googleapis.com/v4/spreadsheets/"+cfg.spreadsheetId;
  }
  private async call(url:string,method:"GET"|"POST",body?:object):Promise<Obj>{
    const token=await this.auth.getToken();
    if(!/^[!-~]{1,8192}$/.test(token))throw new Error("SHEET_AUTH_INVALID");
    try{
      const res=await this.request(url,{method,headers:{Authorization:"Bearer "+token,...(body?{"Content-Type":"application/json"}:{})},body:body?JSON.stringify(body):undefined,redirect:"error",signal:AbortSignal.timeout(this.cfg.timeoutMs)});
      if(!res.ok)throw new Error();
      return obj(await res.json());
    }catch{throw new Error(method==="POST"?"SHEET_WRITE_FAILED":"SHEET_READ_FAILED");}
  }
  private index(i:number){if(!Number.isInteger(i)||i<1||i>this.cfg.rowCapacity)throw new Error("SHEET_SLOT_OUT_OF_RANGE");}
  async readSlot(i:number):Promise<SlotSnapshot>{
    this.index(i);
    const name="'"+this.cfg.sheetName.replace(/'/g,"''")+"'";
    const url=new URL(this.endpoint);
    url.searchParams.append("ranges",name+"!A1:"+this.lastColumn+"1");url.searchParams.append("ranges",name+"!A"+(i+1)+":"+this.lastColumn+(i+1));
    url.searchParams.set("fields","spreadsheetId,namedRanges(namedRangeId,name,range),sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)),data(startRow,startColumn,rowData(values(userEnteredValue))))");
    url.searchParams.set("includeGridData","true");
    const result=await this.call(url.toString(),"GET");
    if(result.spreadsheetId!==this.cfg.spreadsheetId)throw new Error("SHEET_ID_MISMATCH");
    const sheet=arr(result.sheets).map(obj).find(s=>obj(s.properties).sheetId===this.cfg.sheetId);
    if(!sheet)throw new Error("SHEET_TAB_MISSING");
    const properties=obj(sheet.properties),grid=obj(properties.gridProperties);
    if(properties.title!==this.cfg.sheetName||typeof grid.rowCount!=="number"||grid.rowCount<this.cfg.rowCapacity+1||typeof grid.columnCount!=="number"||grid.columnCount<this.columns)throw new Error("SHEET_GRID_INVALID");
    const blocks=arr(sheet.data).map(obj);
    if(blocks.some(b=>(b.startColumn??0)!==0||!([0,i].includes(Number(b.startRow??0))))||blocks.filter(b=>(b.startRow??0)===0).length!==1||blocks.filter(b=>b.startRow===i).length>1)throw new Error("SHEET_RESPONSE_INVALID");
    const header=extractRow(blocks.find(b=>(b.startRow??0)===0));
    const row=extractRow(blocks.find(b=>b.startRow===i));
    const markers=arr(result.namedRanges).map(obj).filter(m=>typeof m.name==="string"&&m.name.startsWith("nz_")).map(m=>{
      if(typeof m.name!=="string"||typeof m.namedRangeId!=="string")throw new Error("SHEET_MARKER_INVALID");
      const r=obj(m.range);
      const range={sheetId:r.sheetId??0,startRowIndex:r.startRowIndex??0,endRowIndex:r.endRowIndex,startColumnIndex:r.startColumnIndex??0,endColumnIndex:r.endColumnIndex};
      if(Object.values(range).some(v=>typeof v!=="number"||!Number.isSafeInteger(v)))throw new Error("SHEET_MARKER_INVALID");
      return {name:m.name,namedRangeId:m.namedRangeId,range:range as SlotRange};
    });
    return {header,row,markers};
  }
  async writeSlot(i:number,row:Cell[],markers:EventMarker[]):Promise<void>{
    this.index(i);
    if(row.length!==this.columns||markers.length<1||markers.length>2||markers.some(m=>m.range.sheetId!==this.cfg.sheetId||m.range.startRowIndex!==i||m.range.endRowIndex!==i+1||m.range.startColumnIndex!==0||m.range.endColumnIndex!==this.columns||!/^nz_[a-zA-Z0-9_]+$/.test(m.name)||!/^nz_[a-f0-9]{64}$/.test(m.namedRangeId)))throw new Error("SHEET_WRITE_INVALID");
    const range={sheetId:this.cfg.sheetId,startRowIndex:i,endRowIndex:i+1,startColumnIndex:0,endColumnIndex:this.columns};
    const result=await this.call(this.endpoint+":batchUpdate","POST",{requests:[...markers.map(namedRange=>({addNamedRange:{namedRange}})),{updateCells:{range,rows:[{values:row.map(v=>({userEnteredValue:typeof v==="number"?{numberValue:v}:{stringValue:v}}))}],fields:"userEnteredValue"}}]});
    if(result.spreadsheetId!==this.cfg.spreadsheetId||arr(result.replies).length!==markers.length+1)throw new Error("SHEET_WRITE_UNCONFIRMED");
  }
}
