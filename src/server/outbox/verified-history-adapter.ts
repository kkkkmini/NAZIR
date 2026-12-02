import type {SqlExecutor} from "../db/sql";
import {isOrderNumber} from "../booking/order-number";
import type {MirrorAdapter,ApplyResult} from "./adapter";
import {projectOrderEvent,type OrderPatch} from "./projection";
import {PilotGoogleSheetsAdapter,verifySlotHistory,type AtomicSheetStore,type SheetPilotConfig} from "./sheets-writer";
import {decodeSheetValues} from "./sheets-reader";
type HistoryRow={order_number:string;event_type:string;version:string;payload:unknown;status:string};
const fingerprint=(p:OrderPatch)=>JSON.stringify([p.orderNumber,p.version.toString(),Object.entries(p.fields).sort(([a],[b])=>a<b?-1:a>b?1:0)]);
/** All-order composition, tested with isolated stores only. Production/real global
 * configuration deliberately unwired. Each write is checked against its own immutable
 * contiguous history, not a blanket trust of any row or previous SENT bit.
 */
export class VerifiedHistoryAdapter implements MirrorAdapter{
 private readonly writer:PilotGoogleSheetsAdapter;
 constructor(private readonly sql:SqlExecutor,private readonly store:AtomicSheetStore,private readonly config:SheetPilotConfig){
   if(config.environment!=="test")throw new Error("GLOBAL_MIRROR_NOT_ACTIVATED");
   this.writer=new PilotGoogleSheetsAdapter(store,config);
 }
 private async inspect(p:OrderPatch){
   if(!isOrderNumber(p.orderNumber)||p.version<BigInt(1)||p.version>BigInt(100))throw new Error("MIRROR_HISTORY_INVALID");
   const rows=await this.sql<HistoryRow>(`SELECT o.order_number,e.event_type,e.aggregate_version::text AS version,e.payload,e.status
     FROM orders o JOIN outbox_events e ON e.aggregate_id=o.id AND e.aggregate_type='ORDER'
     WHERE o.order_number=$1 ORDER BY e.aggregate_version LIMIT 101`,[p.orderNumber]);
   if(!rows.length||rows.length>100)throw new Error("MIRROR_HISTORY_INVALID");
   const history=rows.map((r,i)=>{
     const patch=projectOrderEvent(r.event_type,BigInt(r.version),r.payload);
     if(r.order_number!==p.orderNumber||patch.orderNumber!==p.orderNumber||patch.version!==BigInt(i+1))throw new Error("MIRROR_HISTORY_INVALID");
     return {patch,status:r.status};
   });
   const target=history[Number(p.version)-1];
   if(!target||fingerprint(target.patch)!==fingerprint(p))throw new Error("MIRROR_HISTORY_MISMATCH");
   const offset=BigInt(p.orderNumber.split("-")[2])-this.config.firstSequence;
   if(offset<BigInt(0)||offset>=BigInt(this.config.rowCapacity))throw new Error("SHEET_SLOT_OUT_OF_RANGE");
   const snap=await this.store.readSlot(Number(offset)+1);
   if(!verifySlotHistory(snap,history,this.config))throw new Error("MIRROR_HISTORY_MISMATCH");
   const row=decodeSheetValues([snap.header,snap.row],this.config.schema).rows[0];
   return row?.version??BigInt(0);
 }
 async apply(p:OrderPatch):Promise<ApplyResult>{await this.inspect(p);return this.writer.apply(p);}
 async verifySupersession(p:OrderPatch):Promise<void>{
   if(await this.inspect(p)<=p.version)throw new Error("MIRROR_SUPERSESSION_UNVERIFIED");
 }
}
