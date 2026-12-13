import {randomBytes,randomInt} from "node:crypto";
import {manualTransferPreviewAllowed} from "../config/manual-transfer-preview";
import type {EmergencySnapshot} from "./emergency-snapshot";
import type {GoogleTokenSource} from "./google-service-auth";
export function emergencySheetsConfig(env:Record<string,string|undefined>){
 if(!manualTransferPreviewAllowed(env)||env.NAZIR_EMERGENCY_SHEETS_TEST_ENABLED!=="true")return null;
 const spreadsheetId=env.NAZIR_EMERGENCY_SHEETS_ID??"",showId=env.NAZIR_EMERGENCY_SHEETS_SHOW_ID??"",clientEmail=env.NAZIR_EMERGENCY_SHEETS_CLIENT_EMAIL??"",privateKey=env.NAZIR_EMERGENCY_SHEETS_PRIVATE_KEY??"";
 const reserved=[env.GOOGLE_SHEETS_SPREADSHEET_ID,env.NAZIR_SHEETS_PILOT_APPROVED_SPREADSHEET_ID,env.NAZIR_SHEETS_OP_APPROVED_SPREADSHEET_ID,env.NAZIR_TRANSFER_SHEETS_SPREADSHEET_ID,env.NAZIR_TRANSFER_SHEETS_APPROVED_SPREADSHEET_ID];
 if(!/^[A-Za-z0-9_-]{20,150}$/.test(spreadsheetId)||spreadsheetId!==env.NAZIR_EMERGENCY_SHEETS_APPROVED_ID||reserved.includes(spreadsheetId)||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(showId)||!clientEmail||!privateKey)throw Error("EMERGENCY_SHEETS_CONFIG_INVALID");
 return {spreadsheetId,showId,clientEmail,privateKey,timeoutMs:15000,includeContacts:env.NAZIR_EMERGENCY_SYNTHETIC_CONTACTS_APPROVED==="true"};
}
/** Append a new generation, never overwrite prior tabs or manual log. Writer can still edit old tabs;
 * this is a pilot, NOT independently owned historical backup. */
export function buildEmergencyBatch(snapshot:EmergencySnapshot,nonce:string,ids:number[]){
 if(!/^[a-f0-9]{12}$/.test(nonce)||ids.length!==snapshot.tabs.length||new Set(ids).size!==ids.length||ids.some(id=>!Number.isInteger(id)||id<1||id>2147483647))throw Error("BACKUP_GENERATION_INVALID");
 const stamp=snapshot.asOf.replace(/[^0-9]/g,"").slice(0,14)+"-"+nonce;
 const tabs=snapshot.tabs.map((t,i)=>({...t,id:ids[i],title:stamp+" "+t.name}));
 const requests=tabs.flatMap(t=>[
  {addSheet:{properties:{sheetId:t.id,title:t.title,gridProperties:{rowCount:Math.max(2,t.rows.length),columnCount:t.rows[0].length,frozenRowCount:1}}}},
  {updateCells:{start:{sheetId:t.id,rowIndex:0,columnIndex:0},rows:t.rows.map(r=>({values:r.map(s=>({userEnteredValue:{stringValue:s}}))})),fields:"userEnteredValue"}}
 ]);
 return {tabs,requests};
}
const normalize=(r:unknown[],n:number)=>Array.from({length:n},(_,i)=>String(r[i]??""));
export async function writeEmergencyGeneration(snapshot:EmergencySnapshot,spreadsheetId:string,auth:GoogleTokenSource,fetcher:typeof fetch=fetch){
 const nonce=randomBytes(6).toString("hex");
 const batch=buildEmergencyBatch(snapshot,nonce,Array.from({length:snapshot.tabs.length},()=>randomInt(1,2147483647)));
 const base="https://sheets.googleapis.com/v4/spreadsheets/"+encodeURIComponent(spreadsheetId);
 const headers={Authorization:"Bearer "+await auth.getToken(),"Content-Type":"application/json"};
 const body=JSON.stringify({requests:batch.requests});
 if(Buffer.byteLength(body)>8_000_000)throw Error("BACKUP_PAYLOAD_LIMIT");
 const write=await fetcher(base+":batchUpdate",{method:"POST",headers,body,signal:AbortSignal.timeout(20000),redirect:"error",cache:"no-store"});
 if(!write.ok)throw Error("BACKUP_WRITE_FAILED");
 const ranges=new URLSearchParams({valueRenderOption:"UNFORMATTED_VALUE"});
 for(const t of batch.tabs)ranges.append("ranges","'"+t.title+"'!A1:"+String.fromCharCode(64+t.rows[0].length)+t.rows.length);
 const read=await fetcher(base+"/values:batchGet?"+ranges.toString(),{headers,signal:AbortSignal.timeout(20000),redirect:"error",cache:"no-store"});
 if(!read.ok)throw Error("BACKUP_READBACK_FAILED");
 const result=await read.json() as {valueRanges?:{values?:unknown[][]}[]};
 if(result.valueRanges?.length!==batch.tabs.length)throw Error("BACKUP_READBACK_MISMATCH");
 for(let i=0;i<batch.tabs.length;i++){const expected=batch.tabs[i].rows,actual=result.valueRanges[i].values??[];if(actual.length!==expected.length||expected.some((r,j)=>JSON.stringify(r)!==JSON.stringify(normalize(actual[j]??[],r.length))))throw Error("BACKUP_READBACK_MISMATCH");}
 return {asOf:snapshot.asOf,generation:nonce,tabs:batch.tabs.length,rows:batch.tabs.reduce((n,t)=>n+t.rows.length-1,0)};
}
