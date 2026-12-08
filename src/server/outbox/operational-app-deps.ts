import "server-only";
import {getPrisma} from "../db/client";
import type {SqlExecutor} from "../db/sql";
import type {OperationalDeps} from "./operations";
import {operationalCronSecret,isManualJobCandidate} from "../jobs/manual-job-config";
import {manualTransferPreviewAllowed} from "../config/manual-transfer-preview";
import {operationalEnvironment,consistencyEnabled,operationalDeliveryConfig} from "./operational-config";
import {GoogleServiceAuth} from "./google-service-auth";
import {GoogleSheetsAtomicTransport} from "./sheets-transport";
import {PilotGoogleSheetsAdapter,verifySlotHistory} from "./sheets-writer";
import {RecoverableOutboxRepository} from "./failure-repository";
import {projectOrderEvent} from "./projection";
const sql:SqlExecutor=(query,params)=>getPrisma().$queryRawUnsafe(query,...params);
export const operationalAppDeps:OperationalDeps={
  cronSecret:()=>operationalCronSecret(process.env),
  sql:()=>sql,
  environment:()=>operationalEnvironment(process.env),
  enabled:kind=>kind==="consistency"?!isManualJobCandidate(process.env)&&consistencyEnabled(process.env):kind==="outbox"&&operationalEnvironment(process.env)==="preview"&&(manualTransferPreviewAllowed(process.env)?process.env.NAZIR_TRANSFER_SHEETS_ENABLED==="true":process.env.NAZIR_SHEETS_OP_ENABLED==="true"),
  delivery:async()=>{
    const c=operationalDeliveryConfig(process.env);
    if(!c)return null;
    const [db]=await sql<{name:string}>(`SELECT current_database() AS name`,[]);
    if(db?.name!==c.dbName)return null;
    // Never send a previously acknowledged v1 event to a new mirror or reset its status.
    const history=await sql<{order_number:string;event_type:string;version:string;payload:unknown;status:string}>(`SELECT o.order_number,e.event_type,e.aggregate_version::text AS version,e.payload,e.status
      FROM orders o JOIN outbox_events e ON e.aggregate_type='ORDER' AND e.aggregate_id=o.id
      WHERE o.id=$1::uuid AND (NOT $2::boolean OR o.payment_mode=\'MANUAL_TRANSFER\') ORDER BY e.aggregate_version LIMIT 101`,[c.orderId,manualTransferPreviewAllowed(process.env)]);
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
    if(!verifySlotHistory(slot,patches.map((patch,i)=>({patch,status:history[i].status})),c))return null;
    return {repository:new RecoverableOutboxRepository(sql,c.orderId),mirror:new PilotGoogleSheetsAdapter(store,c),batchSize:1};
  },
};
