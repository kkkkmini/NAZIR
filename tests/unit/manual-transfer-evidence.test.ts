import {expect,it} from "vitest";
import {checkReceipt,decideReceipt} from "../../src/server/booking/manual-transfer-evidence";
const createdAt=new Date("2026-12-07T11:00:00Z"),depositDueAt=new Date("2026-12-07T11:10:00Z"),dbNow=new Date("2026-12-07T11:25:00Z");
const order={status:"PENDING",total:BigInt(40000),createdAt,depositDueAt,dbNow,ownsAllSeats:true};
const receipt={accountAlias:"test-account",transactionReference:"bank-verified-1",amountWon:40000,receivedAt:"2026-12-07T11:09:59Z"};
it("accepts timely evidence after report grace, but not money without seats",()=>{const r=checkReceipt(receipt);expect(decideReceipt(r,order)).toBe("NORMAL");expect(decideReceipt(r,{...order,ownsAllSeats:false})).toBe("SEATS_RELEASED");expect(decideReceipt(r,{...order,status:"EXPIRED"})).toBe("SEATS_RELEASED");expect(decideReceipt(r,{...order,status:"PAID"})).toBe("ALREADY_PAID");});
it("routes amount and time mismatch to exception rather than approval",()=>{for(const [p,expected] of [[{amountWon:39999},"UNDERPAID"],[{amountWon:40001},"OVERPAID"],[{receivedAt:"2026-12-07T11:10:00Z"},"LATE"],[{receivedAt:"2026-12-07T10:59:59Z"},"EARLY"],[{receivedAt:"2026-12-07T11:26:00Z"},"FUTURE"]] as const)expect(decideReceipt(checkReceipt({...receipt,...p}),order)).toBe(expected);});
it("refuses invalid amount, ambiguous reference or non-offset time",()=>{for(const p of [{amountWon:0},{amountWon:1.5},{transactionReference:""},{receivedAt:"2026-12-07T11:00:00"}])expect(()=>checkReceipt({...receipt,...p})).toThrow();});
