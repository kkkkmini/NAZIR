import type { SqlExecutor } from "../db/sql";
import { projectOrderEvent, type Cell } from "./projection";
import type { ExpectedMirror } from "./mirror-consistency";

export interface HistoryEvent {
  aggregateId:string;
  eventType:string;
  version:bigint;
  status:string;
  payload:unknown;
}
export interface HistorySnapshot {
  expected:ExpectedMirror[];
  deferredOrderNumbers:string[];
  incompleteAggregates:number;
}
/** Fold event-time history, never live order data. Defer an entire aggregate while any
 * event is unsent, including DEAD, because a successful external write may be unacknowledged.
 * Invalid histories are counted, not used to infer missing/orphan rows. */
export function foldMirrorHistory(events:readonly HistoryEvent[]):HistorySnapshot {
  const groups=new Map<string,HistoryEvent[]>();
  for(const e of events){const g=groups.get(e.aggregateId)??[];g.push(e);groups.set(e.aggregateId,g);}
  const expected:ExpectedMirror[]=[];
  const deferredOrderNumbers:string[]=[];
  let incompleteAggregates=0;
  const seen=new Set<string>();
  for(const g of groups.values()){
    const sorted=[...g].sort((a,b)=>a.version<b.version?-1:a.version>b.version?1:0);
    let number:string|undefined;
    let version=BigInt(0);
    let fields:Record<string,Cell>={};
    let valid=true;
    let deferred=false;
    try{
      for(const e of sorted){
        if(e.version!==version+BigInt(1))throw new Error("HISTORY_GAP");
        const patch=projectOrderEvent(e.eventType,e.version,e.payload);
        if(number!==undefined&&number!==patch.orderNumber)throw new Error("HISTORY_KEY_MISMATCH");
        number=patch.orderNumber;version=e.version;
        fields={...fields,...patch.fields};
        if(e.status!=="SENT"&&e.status!=="SUPERSEDED")deferred=true;
      }
      if(sorted.at(-1)?.status==="SUPERSEDED")deferred=true;
      if(number===undefined||seen.has(number))throw new Error("HISTORY_DUPLICATE_KEY");
    }catch{valid=false;incompleteAggregates++;}
    if(!valid||number===undefined)continue;
    seen.add(number);
    if(deferred)deferredOrderNumbers.push(number);
    else expected.push({orderNumber:number,version,fields});
  }
  return {expected,deferredOrderNumbers,incompleteAggregates};
}
type DbEvent={aggregate_id:string;event_type:string;version:string;status:string;payload:unknown};
/** Full history scan for bounded installations only. No silent truncation: fail closed
 * if the caller's explicit event budget is exceeded. Future operational paging is separate. */
export async function loadMirrorHistory(sql:SqlExecutor,maxEvents:number):Promise<HistorySnapshot>{
  if(!Number.isInteger(maxEvents)||maxEvents<1||maxEvents>1000000)throw new Error("INVALID_HISTORY_BUDGET");
  const rows=await sql<DbEvent>(`SELECT aggregate_id,event_type,aggregate_version::text AS version,status,payload
    FROM outbox_events WHERE aggregate_type='ORDER'
    ORDER BY aggregate_id,aggregate_version,id LIMIT $1::int`,[maxEvents+1]);
  if(rows.length>maxEvents)throw new Error("HISTORY_BUDGET_EXCEEDED");
  return foldMirrorHistory(rows.map(r=>({aggregateId:r.aggregate_id,eventType:r.event_type,version:BigInt(r.version),status:r.status,payload:r.payload})));
}
