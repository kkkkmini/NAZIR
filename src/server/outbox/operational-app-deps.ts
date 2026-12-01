import "server-only";
import {getPrisma} from "../db/client";
import type {SqlExecutor} from "../db/sql";
import type {OperationalDeps} from "./operations";
import {operationalEnvironment,consistencyEnabled,operationalDeliveryConfig} from "./operational-config";
import {GoogleServiceAuth} from "./google-service-auth";
import {GoogleSheetsAtomicTransport} from "./sheets-transport";
import {PilotGoogleSheetsAdapter,PILOT_HEADER_V2} from "./sheets-writer";
import {RecoverableOutboxRepository} from "./failure-repository";
import {projectOrderEvent} from "./projection";
import {createHash} from "node:crypto";
const sql:SqlExecutor=(query,params)=>getPrisma().$queryRawUnsafe(query,...params);
const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
export const operationalAppDeps:OperationalDeps={
  cronSecret:()=>process.env.CRON_SECRET,
  sql:()=>sql,
  environment:()=>operationalEnvironment(process.env),
  enabled:kind=>kind==="consistency"?consistencyEnabled(process.env):kind==="outbox"&&operationalEnvironment(process.env)==="preview"&&process.env.NAZIR_SHEETS_OP_ENABLED==="true",
  delivery:async()=>{
    const c=operationalDeliveryConfig(process.env);
    if(!c)return null;
    const [db]=await sql<{name:string}>(`SELECT current_database() AS name`,[]);
    if(db?.name!==c.dbName)return null;
    // Never send a previously acknowledged v1 event to a new mirror or reset its status.
    const history=await sql<{order_number:string;event_type:string;version:string;payload:unknown;status:string}>(`SELECT o.order_number,e.event_type,e.aggregate_version::text AS version,e.payload,e.status
      FROM orders o JOIN outbox_events e ON e.aggregate_type='ORDER' AND e.aggregate_id=o.id
      WHERE o.id=$1::uuid ORDER BY e.aggregate_version LIMIT 101`,[c.orderId]);
    if(!history.length||history.length>100)return null;
    const patches=history.map((e,i)=>{
      const patch=projectOrderEvent(e.event_type,BigInt(e.version),e.payload);
      if(patch.version!==BigInt(i+1)||patch.orderNumber!==e.order_number||patch.orderNumber!==history[0].order_number)throw new Error("SHEETS_OP_HISTORY_INVALID");
      return patch;
    });
    const offset=BigInt(patches[0].orderNumber.split("-")[2])-c.firstSequence;
    if(offset<0||offset>=BigInt(c.rowCapacity))return null;
    const store=new GoogleSheetsAtomicTransport(c,new GoogleServiceAuth(c));
    const slot=await store.readSlot(Number(offset)+1);
    if(slot.header.length!==PILOT_HEADER_V2.length||!PILOT_HEADER_V2.every((v,i)=>v===slot.header[i]))return null;
    // Verify every previously acknowledged event has the exact marker on this V2 sheet.
    // This check cannot manufacture or repair markers; drift requires manual review.
    for(let i=0;i<history.length;i++){
      if(!["SENT","SUPERSEDED"].includes(history[i].status))continue;
      const p=patches[i],rowIndex=Number(offset)+1;
      const name="nz_evt_"+hash(p.orderNumber+":"+p.version);
      const id="nz_"+hash(JSON.stringify([p.orderNumber,p.version.toString(),Object.entries(p.fields).sort(([a],[b])=>a<b?-1:a>b?1:0)]));
      const matches=slot.markers.filter(m=>m.name===name);
      if(matches.length!==1||matches[0].namedRangeId!==id||matches[0].range.sheetId!==c.sheetId||
        matches[0].range.startRowIndex!==rowIndex||matches[0].range.endRowIndex!==rowIndex+1||
        matches[0].range.startColumnIndex!==0||matches[0].range.endColumnIndex!==PILOT_HEADER_V2.length||
        slot.row[0]!==p.orderNumber||typeof slot.row[1]!=="string"||!/^\d{1,19}$/.test(slot.row[1])||BigInt(slot.row[1])<p.version)return null;
    }
    return {repository:new RecoverableOutboxRepository(sql,c.orderId),mirror:new PilotGoogleSheetsAdapter(store,c),batchSize:1};
  },
};
