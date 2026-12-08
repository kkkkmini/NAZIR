import { describe, expect, it } from "vitest";
import { transferStatusLabel } from "@/components/order/transfer-status-label";

describe("manual transfer customer status", () => {
  it("keeps deposit, report, and confirmation states distinct", () => {
    expect(transferStatusLabel({ status: "PENDING", transferPhase: "DEPOSIT_OPEN" })).toBe("입금 대기");
    expect(transferStatusLabel({ status: "PENDING", transferPhase: "REPORT_ONLY" })).toBe("입금 종료 · 신고 가능");
    expect(transferStatusLabel({ status: "PENDING", transferPhase: "REPORTED" })).toBe("입금 확인 중");
    expect(transferStatusLabel({ status: "PENDING", transferPhase: "RELEASE_DUE" })).toBe("예매 기한 만료");
    expect(transferStatusLabel({ status: "PAID", transferPhase: "CLOSED" })).toBe("예매 확정");
  });
});
