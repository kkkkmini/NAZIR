import { describe,expect,it,vi } from "vitest";
import { decodeSheetValues,GoogleSheetsReader,MIRROR_FIELDS } from "../../../src/server/outbox/sheets-reader";
import { compareMirror } from "../../../src/server/outbox/mirror-consistency";
const header=["orderNumber","version",...MIRROR_FIELDS];
const number="NZ-202611-000001";
const row=(n=number,v="1",status="PENDING")=>[n,v,status,"",1,40000];
describe("read-only sheet mirror",()=>{
  it("preserves exact large decimal version and ignores extra columns",()=>{
    const s=decodeSheetValues([[...header,"private"],[number,"9007199254740993","PENDING"]]);
    expect(s.rows[0].version).toBe(BigInt("9007199254740993"));
    expect(s.rows[0].fields).toEqual({status:"PENDING"});
  });
  it("rejects missing or duplicate headers",()=>{
    expect(()=>decodeSheetValues([header.slice(1)])).toThrow("SHEET_HEADER_INVALID");
    expect(()=>decodeSheetValues([[...header,"version"]])).toThrow("SHEET_HEADER_INVALID");
  });
  it("counts malformed rows without returning their content",()=>{
    const s=decodeSheetValues([header,["private",1],[number,1],[number,"9999999999999999999"],[],row()]);
    expect(s.malformedRows).toBe(3);expect(s.rows).toHaveLength(1);
    expect(s.rows[0].fields.totalAmount).toBe(40000);
  });
  it("reads with unformatted values and a bearer token",async()=>{
    const request=vi.fn<typeof fetch>(async()=>new Response(JSON.stringify({values:[header,row()]})));
    const reader=new GoogleSheetsReader({spreadsheetId:"abc_1",range:"Orders!A1:L",timeoutMs:1000},async()=>"token",request);
    expect((await reader.read()).rows).toHaveLength(1);
    expect(String(request.mock.calls[0][0])).toContain("valueRenderOption=UNFORMATTED_VALUE");
    expect(request.mock.calls[0][1]?.headers).toEqual({Authorization:"Bearer token"});
  });
  it("sanitizes HTTP failures",async()=>{
    const request=vi.fn<typeof fetch>(async()=>new Response("private",{status:429}));
    await expect(new GoogleSheetsReader({spreadsheetId:"abc",range:"A:L",timeoutMs:1000},async()=>"token",request).read()).rejects.toThrow("SHEET_RATE_LIMIT");
  });
  it("detects missing duplicate orphan ahead behind mismatch and malformed",()=>{
    const n=(i:number)=>"NZ-202611-"+String(i).padStart(6,"0");
    const expected=[1,2,3,4,5].map(i=>({orderNumber:n(i),version:BigInt(2),fields:{status:"PAID"}}));
    const snapshot=decodeSheetValues([header,[n(2),"2","PAID"],[n(2),"2","PAID"],[n(3),"1","PAID"],[n(4),"3","PAID"],[n(5),"2","PENDING"],[n(6),"1","PENDING"],["private"]]);
    const issues=compareMirror(expected,snapshot);
    expect(issues.map(i=>i.code).sort()).toEqual(["MALFORMED_ROW","DUPLICATE_ROW","ORPHAN_ROW","MISSING_ROW","VERSION_BEHIND","VERSION_AHEAD","FIELD_MISMATCH"].sort());
    expect(issues.find(i=>i.code==="FIELD_MISMATCH")?.fields).toEqual(["status"]);
  });
  it("does not classify a deferred order as orphan",()=>{
    expect(compareMirror([],decodeSheetValues([header,row()]),[number])).toEqual([]);
  });
  it("returns no issues for matching rows",()=>{
    expect(compareMirror([{orderNumber:number,version:BigInt(1),fields:{status:"PENDING",seatCount:1,totalAmount:40000}}],decodeSheetValues([header,row()]))).toEqual([]);
  });
});
