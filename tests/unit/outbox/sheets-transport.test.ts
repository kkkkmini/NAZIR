import {describe,expect,it,vi} from "vitest";
import {GoogleSheetsAtomicTransport} from "../../../src/server/outbox/sheets-transport";
import {PilotGoogleSheetsAdapter,PILOT_HEADER} from "../../../src/server/outbox/sheets-writer";
import {projectOrderEvent} from "../../../src/server/outbox/projection";
const cfg={spreadsheetId:"test_id",sheetId:7,sheetName:"Orders",rowCapacity:100,timeoutMs:1000};
const auth={getToken:async()=>"test-token"};
const grid=(values:unknown[])=>({rowData:[{values:values.map(v=>({userEnteredValue:typeof v==="number"?{numberValue:v}:{stringValue:v}}))}]});
const response=()=>new Response(JSON.stringify({spreadsheetId:cfg.spreadsheetId,namedRanges:[],sheets:[{properties:{sheetId:7,title:"Orders",gridProperties:{rowCount:101,columnCount:12}},data:[grid(PILOT_HEADER),{startRow:1,...grid([])}]}]}));
describe("Sheets REST pilot transport",()=>{
  it("reads fixed slot and writes one atomic literal-cell batch",async()=>{
    const fetcher=vi.fn<typeof fetch>().mockResolvedValueOnce(response()).mockResolvedValueOnce(new Response(JSON.stringify({spreadsheetId:"test_id",replies:[{},{},{}]})));
    const store=new GoogleSheetsAtomicTransport(cfg,auth,fetcher);
    const adapter=new PilotGoogleSheetsAdapter(store,{sheetId:7,firstSequence:BigInt(1),rowCapacity:100,environment:"test"});
    const patch=projectOrderEvent("ORDER_CREATED",BigInt(1),{orderNumber:"NZ-202611-000001",status:"PENDING",showSessionId:"12345678-1234-1234-1234-123456789012",seatCount:2,totalAmount:40000,holdExpiresAt:"2026-11-29T00:07:00.000Z"});
    expect(await adapter.apply(patch)).toBe("APPLIED");
    expect(new URL(String(fetcher.mock.calls[0][0])).searchParams.getAll("ranges")).toEqual(["'Orders'!A1:L1","'Orders'!A2:L2"]);
    expect(fetcher.mock.calls[1][1]?.headers).toMatchObject({Authorization:"Bearer test-token"});
    const body=JSON.parse(String(fetcher.mock.calls[1][1]?.body));
    expect(body.requests).toHaveLength(3);
    expect(body.requests[0].addNamedRange.namedRange.name).toMatch(/^nz_slot_/);
    expect(body.requests[2].updateCells.rows[0].values[1]).toEqual({userEnteredValue:{stringValue:"1"}});
    expect(body.requests[2].updateCells.rows[0].values[5]).toEqual({userEnteredValue:{numberValue:40000}});
  });
  it("sanitizes API failures and rejects invalid indices",async()=>{
    const store=new GoogleSheetsAtomicTransport(cfg,auth,async()=>new Response("secret",{status:403}));
    await expect(store.readSlot(1)).rejects.toThrow("SHEET_READ_FAILED");await expect(store.readSlot(101)).rejects.toThrow("SHEET_SLOT_OUT_OF_RANGE");
  });
});
