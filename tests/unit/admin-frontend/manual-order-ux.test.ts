import {describe,it,expect} from "vitest";
import {manualStatus,manualGuide,initialManualTab} from "@/components/admin/model/manual-order-ux";
import type {OrderDetail} from "@/components/admin/api/types";
const order={status:"PENDING",depositReportedAt:null,depositDueAt:"2026-12-08T11:10:00Z",holdExpiresAt:"2026-12-08T11:20:00Z",serverNow:"2026-12-08T11:21:00Z",refunds:[]} as unknown as OrderDetail;
describe("manual operator workspace",()=>{
 it("reported protection outranks elapsed time",()=>{expect(manualStatus(order).label).toBe("만료 처리 대상");expect(manualStatus({...order,depositReportedAt:"2026-12-08T11:12:00Z"}).label).toBe("입금 확인 대기");expect(manualGuide({...order,depositReportedAt:"2026-12-08T11:12:00Z"}).text).toContain("보호");});
 it("distinguishes report-only and paid",()=>{expect(manualStatus({...order,serverNow:"2026-12-08T11:15:00Z"}).label).toBe("입금 완료 요청 대기");expect(manualStatus({...order,status:"PAID"}).label).toBe("예매 확정");});
 it("opens the relevant task on navigation",()=>{expect(initialManualTab(order,"/admin/deposits?view=refunds",null)).toBe("refund");expect(initialManualTab(order,"/admin/deposits?view=unresolved",null)).toBe("receipt");expect(initialManualTab(order,"/admin/orders","r")).toBe("refund");});
});