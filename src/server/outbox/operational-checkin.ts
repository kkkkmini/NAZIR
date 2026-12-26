import type {BackupTab, Grid} from "./operational-backup";

export const CHECKIN_SHEET_ID=81006;
export const CHECKIN_SHEET_TITLE="현장 입장";
const FIRST_DATA_ROW=7;
const LAST_DATA_ROW=20006;
const key=(date:string,seat:string,order:string)=>JSON.stringify([date,seat,order]);
const literal=(value:string|boolean)=>({userEnteredValue:typeof value==="boolean"?{boolValue:value}:{stringValue:value}});
const formula=(value:string)=>({userEnteredValue:{formulaValue:value}});
const rowRef=(column:string)=>`INDEX($${column}$7:$${column}$20006,ROW()-6)`;

/** Append only: the identity is session + seat + order, not the row or seat alone.
 * Existing user-entered checkboxes and notes are never rewritten.
 */
export function checkinAppendRequest(tabs:BackupTab[],grid:Grid,existing:unknown[][]){
 if(grid.sheetId!==CHECKIN_SHEET_ID||grid.title!==CHECKIN_SHEET_TITLE||!grid.gridProperties||grid.gridProperties.rowCount<LAST_DATA_ROW||grid.gridProperties.columnCount<9)throw Error("CHECKIN_GRID_INVALID");
 if(existing.length>LAST_DATA_ROW-FIRST_DATA_ROW+1)throw Error("CHECKIN_CAPACITY_EXCEEDED");
 const seen=new Set<string>();
 for(const row of existing){
  if(!row.length||row.every(v=>v===""||v===null))continue;
  const [date,seat,order]=row;
  if(typeof date!=="string"||typeof seat!=="string"||typeof order!=="string"||!date||!seat||!order)throw Error("CHECKIN_KEY_INVALID");
  const k=key(date,seat,order);
  if(seen.has(k))throw Error("CHECKIN_DUPLICATE_KEY");
  seen.add(k);
 }
 const seats=tabs.find(t=>t.name==="좌석 현황");
 if(!seats)throw Error("CHECKIN_SEAT_SOURCE_MISSING");
 const orderRef=rowRef("E");
 const current=new Set<string>();
 const rows=[];
 for(const [date,seat,status,order] of seats.rows.slice(1)){
  if(status!=="SOLD")continue;
  if(typeof date!=="string"||typeof seat!=="string"||typeof order!=="string"||!date||!seat||!order)throw Error("CHECKIN_SOLD_KEY_INVALID");
  const k=key(date,seat,order);
  if(current.has(k))throw Error("CHECKIN_DUPLICATE_SOLD");
  current.add(k);
  if(seen.has(k))continue;
  rows.push({values:[
   {},{...literal(false),dataValidation:{condition:{type:"BOOLEAN"},strict:true}},
   literal(date),literal(seat),literal(order),
   formula(`=IFNA(VLOOKUP(${orderRef},'예매 명단'!$A$2:$C$20001,2,FALSE),"예매 없음")`),
   formula(`=IFNA(RIGHT(VLOOKUP(${orderRef},'예매 명단'!$A$2:$C$20001,3,FALSE),4),"")`),
   formula(`=IF(COUNTIFS('좌석 현황'!$A$2:$A$1201,${rowRef("C")},'좌석 현황'!$B$2:$B$1201,${rowRef("D")},'좌석 현황'!$C$2:$C$1201,"SOLD",'좌석 현황'!$D$2:$D$1201,${orderRef})=1,"확정","재확인")`),
   {}
  ]});
 }
 if(existing.length+rows.length>LAST_DATA_ROW-FIRST_DATA_ROW+1)throw Error("CHECKIN_CAPACITY_EXCEEDED");
 return rows.length?{appendCells:{sheetId:CHECKIN_SHEET_ID,rows,fields:"userEnteredValue,dataValidation"}}:null;
}
