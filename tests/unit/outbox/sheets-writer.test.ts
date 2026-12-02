import {describe,expect,it} from "vitest";
import {PilotGoogleSheetsAdapter,PILOT_HEADER,verifySlotHistory,type AtomicSheetStore,type EventMarker,type SlotSnapshot} from "../../../src/server/outbox/sheets-writer";
import {projectOrderEvent,type Cell} from "../../../src/server/outbox/projection";
const cfg={sheetId:1,firstSequence:BigInt(1),rowCapacity:100,environment:"test" as const};
const orderNumber="NZ-202611-000001";
const create=(n=orderNumber)=>projectOrderEvent("ORDER_CREATED",BigInt(1),{orderNumber:n,status:"PENDING",showSessionId:"12345678-1234-1234-1234-123456789012",seatCount:1,totalAmount:40000,holdExpiresAt:"2026-11-29T00:07:00.000Z"});
const cancel=projectOrderEvent("ORDER_CANCELED",BigInt(2),{orderNumber,status:"CANCELED",releasedSeats:1});
class Store implements AtomicSheetStore{
  rows=new Map<number,Cell[]>();markers=new Map<string,EventMarker>();failAfter=false;failBefore=false;
  async readSlot(i:number):Promise<SlotSnapshot>{return {header:[...PILOT_HEADER],row:[...(this.rows.get(i)??[])],markers:[...this.markers.values()]};}
  async writeSlot(i:number,row:Cell[],markers:EventMarker[]){
    if(this.failBefore||markers.some(m=>this.markers.has(m.name)))throw new Error("private");
    for(const m of markers)this.markers.set(m.name,m);
    this.rows.set(i,[...row]);if(this.failAfter)throw new Error("private");
  }
}
describe("fixed-slot Sheets pilot",()=>{
  it("merges, replays and fences stale versions",async()=>{
    const s=new Store();const a=new PilotGoogleSheetsAdapter(s,cfg);
    expect(await a.apply(create())).toBe("APPLIED");expect(await a.apply(cancel)).toBe("APPLIED");
    expect(await a.apply(cancel)).toBe("DUPLICATE");expect(await a.apply(create())).toBe("SUPERSEDED");
    expect(s.rows.get(1)?.slice(0,6)).toEqual([orderNumber,"2","CANCELED","12345678-1234-1234-1234-123456789012",1,40000]);expect(s.rows.size).toBe(1);
  });
  it("deduplicates simultaneous identical writes",async()=>{
    const s=new Store();const a=new PilotGoogleSheetsAdapter(s,cfg);
    expect((await Promise.all([a.apply(create()),a.apply(create())])).sort()).toEqual(["APPLIED","DUPLICATE"]);
    expect(s.rows.size).toBe(1);expect(s.markers.size).toBe(2);
  });
  it("fences delayed old request after newer version",async()=>{
    const s=new Store();let release!:()=>void;let started!:()=>void;
    const gate=new Promise<void>(r=>{release=r;});const ready=new Promise<void>(r=>{started=r;});
    const slow:AtomicSheetStore={readSlot:i=>s.readSlot(i),async writeSlot(i,row,markers){started();await gate;await s.writeSlot(i,row,markers);}};
    const delayed=new PilotGoogleSheetsAdapter(slow,cfg).apply(create());await ready;
    const fast=new PilotGoogleSheetsAdapter(s,cfg);await fast.apply(create());await fast.apply(cancel);release();
    expect(await delayed).toBe("SUPERSEDED");expect(s.rows.get(1)?.slice(0,3)).toEqual([orderNumber,"2","CANCELED"]);
  });
  it("recovers ambiguous success and preserves state on failure",async()=>{
    const s=new Store();const a=new PilotGoogleSheetsAdapter(s,cfg);s.failAfter=true;
    expect(await a.apply(create())).toBe("DUPLICATE");s.failAfter=false;s.failBefore=true;
    await expect(a.apply(cancel)).rejects.toThrow("SHEET_WRITE_UNCONFIRMED");expect(s.rows.get(1)?.[1]).toBe("1");
  });
  it("rejects gaps, conflicting payloads and slot collisions",async()=>{
    const s=new Store();const a=new PilotGoogleSheetsAdapter(s,cfg);await expect(a.apply(cancel)).rejects.toThrow("MIRROR_VERSION_GAP");await a.apply(create());
    await expect(a.apply({...create(),fields:{...create().fields,totalAmount:50000}})).rejects.toThrow("SHEET_MARKER_CONFLICT");
    await expect(a.apply(create("NZ-202612-000001"))).rejects.toThrow("SHEET_MARKER_CONFLICT");
    await expect(a.apply(create("NZ-202611-000101"))).rejects.toThrow("SHEET_SLOT_OUT_OF_RANGE");
  });
  it("fails closed after external deletion",async()=>{
    const s=new Store();const a=new PilotGoogleSheetsAdapter(s,cfg);await a.apply(create());s.rows.delete(1);
    await expect(a.apply(create())).rejects.toThrow("SHEET_MARKER_WITHOUT_ROW");
  });
  it("rejects non-allowlisted fields and production",async()=>{
    const a=new PilotGoogleSheetsAdapter(new Store(),cfg);
    await expect(a.apply({...create(),fields:{...create().fields,phone:"private"}})).rejects.toThrow("SHEET_PATCH_INVALID");
    expect(()=>new PilotGoogleSheetsAdapter(new Store(),{...cfg,environment:"production" as "test"})).toThrow("SHEET_PILOT_CONFIG_INVALID");
  });
});

it("preflight verifies cumulative row fields and all markers, including unacknowledged writes",async()=>{
 const store=new Store(),writer=new PilotGoogleSheetsAdapter(store,cfg);
 const history=[{patch:create(),status:"SENT"},{patch:cancel,status:"PROCESSING"}];
 expect(verifySlotHistory(await store.readSlot(1),history,cfg)).toBe(false);
 await writer.apply(create());expect(verifySlotHistory(await store.readSlot(1),history,cfg)).toBe(true);
 await writer.apply(cancel);expect(verifySlotHistory(await store.readSlot(1),history,cfg)).toBe(true);
 const snapshot=await store.readSlot(1);
 const bad=[...snapshot.row];bad[5]=99999;
 expect(verifySlotHistory({...snapshot,row:bad},history,cfg)).toBe(false);
 expect(verifySlotHistory({...snapshot,markers:snapshot.markers.filter(m=>!m.name.startsWith("nz_slot_"))},history,cfg)).toBe(false);
 expect(verifySlotHistory({...snapshot,markers:snapshot.markers.slice(0,-1)},history,cfg)).toBe(false);
 expect(verifySlotHistory(snapshot,history.slice(0,1),cfg)).toBe(false);
});

import {VerifiedHistoryAdapter} from "../../../src/server/outbox/verified-history-adapter";
import type {SqlExecutor} from "../../../src/server/db/sql";
it("multi-order mirror proves each history, recovers writes and never accepts a missing newer row",async()=>{
 const store=new Store(),other="NZ-202611-000002";
 const history=new Map([[orderNumber,[
  {order_number:orderNumber,event_type:"ORDER_CREATED",version:"1",payload:{orderNumber,...create().fields},status:"PROCESSING"},
  {order_number:orderNumber,event_type:"ORDER_CANCELED",version:"2",payload:{orderNumber,...cancel.fields},status:"PENDING"}
 ]],[other,[{order_number:other,event_type:"ORDER_CREATED",version:"1",payload:{orderNumber:other,...create(other).fields},status:"PROCESSING"}]]]);
 const sql:SqlExecutor=async <T>(_q:string,params:unknown[])=>structuredClone(history.get(String(params[0]))??[]) as T[];
 const a=new VerifiedHistoryAdapter(sql,store,cfg);
 await expect(a.apply({...create(),fields:{...create().fields,totalAmount:5}})).rejects.toThrow("MIRROR_HISTORY_MISMATCH");
 expect(await a.apply(create())).toBe("APPLIED");
 history.get(orderNumber)![0].status="SENT";
 expect(await a.apply(create(other))).toBe("APPLIED");
 expect(await a.apply(cancel)).toBe("APPLIED");
 history.get(orderNumber)![1].status="SENT";
 await expect(a.verifySupersession(create())).resolves.toBeUndefined();
 expect(store.rows.size).toBe(2);
 store.rows.delete(1);
 await expect(a.verifySupersession(create())).rejects.toThrow();
 expect(store.rows.size).toBe(1);
});
