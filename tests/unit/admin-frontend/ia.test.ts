import { describe, expect, it } from "vitest";
import { CASE_TYPE } from "@/components/admin/model/labels";
import { caseGuide, paymentCause } from "@/components/admin/orders/order-inline";
import { isActive, NAV_ITEMS, MANUAL_NAV_ITEMS, SETTINGS_ITEM } from "@/components/admin/shell/admin-shell";
import { SETTINGS_TABS } from "@/components/admin/settings/ops-settings";

describe("A-2 페이지 계층(IA)", () => {
  it("주 메뉴는 대시보드·좌석 관리·예매 관리, 하단은 설정", () => {
    expect(NAV_ITEMS.map((n) => n.label)).toEqual(["대시보드", "좌석 관리", "예매 관리"]);
    expect(SETTINGS_ITEM.label).toBe("설정");
    expect(SETTINGS_TABS.map((t) => t.label)).toEqual(["관리자 계정", "보안 설정", "작업 기록", "정산·Sheets", "서비스 상태"]);
  });
  it("계좌이체 메뉴는 운영 순서대로 배치하고 업무 목록을 활성화한다",()=>{
    expect(MANUAL_NAV_ITEMS.map(n=>n.href)).toEqual(["/admin","/admin/orders","/admin/deposits","/admin/seats"]);
    expect(isActive("/admin/deposits","/admin/deposits")).toBe(true);
    expect(isActive("/admin/deposits","/admin/orders")).toBe(false);
    expect(SETTINGS_TABS.map(t=>t.href)).toEqual(["/admin/settings","/admin/settings/security","/admin/audit","/admin/sheets","/admin/system"]);
  });
  it("전체 결제·환불·사안 원장은 기술 진단(설정) 소속 — 예매 관리 메뉴가 켜지지 않는다", () => {
    for (const p of ["/admin/payments", "/admin/payments/x", "/admin/refunds", "/admin/review-cases", "/admin/review-cases/x"]) {
      expect(isActive(p, "/admin/settings"), p).toBe(true);
      expect(isActive(p, "/admin/orders"), p).toBe(false);
      expect(isActive(p, "/admin"), p).toBe(false);
    }
    expect(isActive("/admin/shows", "/admin")).toBe(true);
    expect(isActive("/admin/orders/abc", "/admin/orders")).toBe(true);
  });
});

describe("예매 상세 안의 사안·결제 안내", () => {
  it("모든 사안 유형에 원인·할 일이 있다(일반 문구로 떨어지지 않음)", () => {
    for (const t of Object.keys(CASE_TYPE)) {
      const g = caseGuide(t);
      expect(g.why, t).not.toMatch(/자동 처리하지 못한 예외/);
      expect(g.todo.length, t).toBeGreaterThan(5);
    }
  });
  it("결과 미확정·환불 검증 대기에는 재실행을 권하지 않는다", () => {
    expect(caseGuide("PAYMENT_UNKNOWN_PROLONGED").todo).toMatch(/재결제·환불을 안내하지/);
    expect(caseGuide("REFUND_VERIFICATION_PENDING").todo).toMatch(/다시 실행하지 마세요/);
  });
  it("결제 사유는 실패·미확인·확인 중·대기만, 성공에는 없음", () => {
    for (const s of ["FAILED", "UNKNOWN", "CONFIRMING", "READY"]) expect(paymentCause(s), s).not.toBeNull();
    for (const s of ["SUCCEEDED", "CANCELED"]) expect(paymentCause(s), s).toBeNull();
  });
});
