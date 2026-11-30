import {describe,expect,it} from "vitest";
import {foldMirrorHistory,loadMirrorHistory,type HistoryEvent} from "../../../src/server/outbox/mirror-history";
import type {SqlExecutor} from "../../../src/server/db/sql";
const number="NZ-202611-000001";
const create:HistoryEvent={aggregateId:"a",eventType:"ORDER_CREATED",version:BigInt(1),status:"SENT",payload:{orderNumber:number,status:"PENDING",showSessionId:"12345678-1234-1234-1234-123456789012",seatCount:1,totalAmount:40000,holdExpiresAt:"2026-11-29T00:07:00.000Z"}};
const cancel:HistoryEvent={aggregateId:"a",eventType:"ORDER_CANCELED",version:BigInt(2),status:"SENT",payload:{orderNumber:number,status:"CANCELED",releasedSeats:1}};
describe("mirror history",()=>{
  it("folds acknowledged event-time patches even in reverse input order",()=>{
    expect(foldMirrorHistory([cancel,create])).toMatchObject({expected:[{orderNumber:number,version:BigInt(2),fields:{status:"CANCELED",totalAmount:40000,releasedSeats:1}}],incompleteAggregates:0});
  });
  it("defers entire aggregate while any write may be pending or ambiguous",()=>{
    for(const status of ["PENDING","PROCESSING","RETRY","DEAD"]){
      expect(foldMirrorHistory([create,{...cancel,status}])).toEqual({expected:[],deferredOrderNumbers:[number],incompleteAggregates:0});
    }
  });
  it("rejects missing history and duplicate versions",()=>{
    expect(foldMirrorHistory([cancel]).incompleteAggregates).toBe(1);
    expect(foldMirrorHistory([create,create]).incompleteAggregates).toBe(1);
  });
  it("fails closed on truncated scan",async()=>{
    const sql:SqlExecutor=async<T>()=>[{aggregate_id:"a",event_type:"ORDER_CREATED",version:"1",status:"SENT",payload:create.payload},{aggregate_id:"a",event_type:"ORDER_CANCELED",version:"2",status:"SENT",payload:cancel.payload}] as T[];
    await expect(loadMirrorHistory(sql,1)).rejects.toThrow("HISTORY_BUDGET_EXCEEDED");
  });
});
