import {describe,it,expect} from "vitest";
import {manualStatus,manualGuide,initialManualTab,canRejectUnfundedReport} from "@/components/admin/model/manual-order-ux";
import type {OrderDetail} from "@/components/admin/api/types";
const order={status:"PENDING",depositReportedAt:null,depositDueAt:"2026-12-08T11:10:00Z",holdExpiresAt:"2026-12-08T11:20:00Z",serverNow:"2026-12-08T11:21:00Z",refunds:[]} as unknown as OrderDetail;
describe("manual operator workspace",()=>{
 it("reported protection outranks elapsed time",()=>{expect(manualStatus(order).label).toBe("만료 처리 대상");expect(manualStatus({...order,depositReportedAt:"2026-12-08T11:12:00Z"}).label).toBe("입금 확인 대기");expect(manualGuide({...order,depositReportedAt:"2026-12-08T11:12:00Z"}).text).toContain("보호");});
 it("distinguishes report-only and paid",()=>{expect(manualStatus({...order,serverNow:"2026-12-08T11:15:00Z"}).label).toBe("입금 완료 요청 대기");expect(manualStatus({...order,status:"PAID"}).label).toBe("예매 확정");});
 it("shows refund progress on a paid order and keeps the completed state",()=>{
  expect(manualStatus({...order,status:"PAID",activeSeatRefundStatus:"REQUESTED"})).toEqual({label:"환불 대기",tone:"amber"});
  expect(manualStatus({...order,status:"PAID",activeSeatRefundStatus:"VERIFYING"})).toEqual({label:"송금 확인 중",tone:"amber"});
  expect(manualStatus({...order,status:"REFUNDED",activeSeatRefundStatus:null}).label).toBe("전액 환불");
 });
 it("opens the relevant task on navigation",()=>{expect(initialManualTab(order,"/admin/deposits?view=refunds",null)).toBe("refund");expect(initialManualTab(order,"/admin/deposits?view=unresolved",null)).toBe("receipt");expect(initialManualTab(order,"/admin/orders","r")).toBe("refund");});
});
describe("미입금 신고 취소 메뉴",()=>{
 const reported={status:"PENDING",phase:"REPORTED",server_now:"2026-12-08T11:21:00Z",hold_expires_at:"2026-12-08T11:20:00Z"};
 it("보호 종료 후 입금 증빙이 없는 신고 주문만 추가 메뉴에 표시",()=>{
  expect(canRejectUnfundedReport(reported,0,null)).toBe(true);
  expect(canRejectUnfundedReport({...reported,server_now:"2026-12-08T11:19:59Z"},0,null)).toBe(false);
  expect(canRejectUnfundedReport({...reported,status:"PAID"},0,null)).toBe(false);
  expect(canRejectUnfundedReport({...reported,phase:"RELEASE_DUE"},0,null)).toBe(false);
  expect(canRejectUnfundedReport(null,0,null)).toBe(false);
 });
 it("입금·반환 증빙이 있거나 조회되지 않은 경우는 숨김",()=>{
  expect(canRejectUnfundedReport(reported,1,null)).toBe(false);
  expect(canRejectUnfundedReport(reported,undefined,null)).toBe(false);
  expect(canRejectUnfundedReport(reported,0,{net:1000,returnPending:false})).toBe(false);
  expect(canRejectUnfundedReport(reported,0,{net:0,returnPending:true})).toBe(false);
  expect(canRejectUnfundedReport(reported,0,{net:0,returnPending:false})).toBe(true);
 });
});
