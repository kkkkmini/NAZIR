import { describe, expect, it } from "vitest";
import { AdminApiError } from "@/components/admin/api/client";
import { mapAdminPath, toCanonicalPath } from "@/components/admin/api/context";
import type { RefundVerifyResult } from "@/components/admin/api/types";
import { runSeatBatch, summarizeResults } from "@/components/admin/model/seats";
import { latestVerifyResult, verifyToast } from "@/components/admin/refunds/refund-workflow";
import { describeRequery } from "@/components/admin/review/review-cases";
import { performLogout } from "@/components/admin/shell/session";

describe("GPT 검토 #1 — 로그아웃 실패를 성공처럼 처리하지 않음", () => {
  it("서버가 로그아웃을 확인하면(성공 또는 이미 만료 401) 통과", async () => {
    await expect(performLogout(async () => null)).resolves.toBeUndefined();
    await expect(performLogout(async () => Promise.reject(new AdminApiError(401, "ADMIN_AUTH_REQUIRED", "x")))).resolves.toBeUndefined();
  });
  it("네트워크·서버 오류는 그대로 던져 화면 이동을 막는다", async () => {
    await expect(performLogout(async () => Promise.reject(new TypeError("Failed to fetch")))).rejects.toThrow("Failed to fetch");
    await expect(performLogout(async () => Promise.reject(new AdminApiError(500, "INTERNAL_ERROR", "x")))).rejects.toBeInstanceOf(AdminApiError);
    await expect(performLogout(async () => Promise.reject(new AdminApiError(403, "CSRF_REJECTED", "x")))).rejects.toBeInstanceOf(AdminApiError);
  });
});

describe("GPT 검토 #2 — 다중 좌석 변경 중단 시 미처리 좌석도 결과에 집계", () => {
  const targets = ["a", "b", "c", "d"].map((id) => ({ id }));
  it("세션 만료로 중단되면 남은 좌석을 '미처리'로 남긴다", async () => {
    const calls: string[] = [];
    const out = await runSeatBatch(
      targets,
      async (id) => {
        calls.push(id);
        if (id === "b") throw new AdminApiError(401, "ADMIN_AUTH_REQUIRED", "x");
        return { changed: true };
      },
      () => "오류",
    );
    expect(calls).toEqual(["a", "b"]);
    expect(out.map((r) => r.seatId)).toEqual(["a", "b", "c", "d"]);
    expect(summarizeResults(out)).toEqual({ changed: 1, unchanged: 0, failed: 1, skipped: 2, total: 4 });
  });
  it("좌석별 상태 충돌은 계속 진행한다", async () => {
    const out = await runSeatBatch(
      targets,
      async (id) => {
        if (id === "b") throw new AdminApiError(409, "INVALID_STATE_TRANSITION", "x", { reason: "SOLD" });
        return { changed: id !== "d" };
      },
      () => "오류",
    );
    expect(summarizeResults(out)).toEqual({ changed: 2, unchanged: 1, failed: 1, skipped: 0, total: 4 });
  });
});

describe("GPT 검토 #3 — 환불 검증 후보 선택 후 최신 결과 반영", () => {
  it("후보 선택 응답이 이전 '후보 선택' 결과를 대체한다", () => {
    const before: RefundVerifyResult = { kind: "SELECT_CANDIDATE", ids: ["x", "y"] };
    const after: RefundVerifyResult = { kind: "EVIDENCE_MATCHED", id: "x", selectionRecorded: true };
    expect(latestVerifyResult(before, after)).toBe(after);
    expect(latestVerifyResult(before, undefined)).toBe(before);
    expect(verifyToast(after)).toMatch(/확인/);
    expect(verifyToast({ kind: "SETTLED" })).toBe("환불 완료가 확인되었습니다.");
    expect(verifyToast({ kind: "PENDING", reason: "SEAT_REFUND_NOT_READY" })).toMatch(/보류/);
  });
});

describe("재조회 결과 문장화(원문 JSON 노출 제거)", () => {
  it("서버 응답 형태별 안내", () => {
    expect(describeRequery({ kind: "CHECKED", results: { approved: 1 } }).tone).toBe("green");
    expect(describeRequery({ kind: "CHECKED", results: { failed: 1 } }).text).toMatch(/실패/);
    expect(describeRequery({ kind: "NOT_DUE_OR_INELIGIBLE" }).tone).toBe("amber");
    expect(describeRequery({ kind: "PROVIDER_UNAVAILABLE" }).tone).toBe("red");
    expect(describeRequery({}).text).not.toMatch(/[{}]/);
  });
});

describe("데모·실서버 경로 매핑", () => {
  it("실서버 콘솔은 경로를 바꾸지 않고, 데모는 /admin/demo 아래로만 이동한다", () => {
    expect(mapAdminPath("/admin", "/admin/orders?x=1")).toBe("/admin/orders?x=1");
    expect(mapAdminPath("/admin/demo", "/admin/orders/1")).toBe("/admin/demo/orders/1");
    expect(mapAdminPath("/admin/demo", "/admin")).toBe("/admin/demo");
    expect(mapAdminPath("/admin/demo", "/admin/demo/seats")).toBe("/admin/demo/seats");
    expect(mapAdminPath("/admin/demo", "/administrator")).toBe("/administrator");
    expect(toCanonicalPath("/admin/demo", "/admin/demo/seats")).toBe("/admin/seats");
    expect(toCanonicalPath("/admin/demo", "/admin/demo")).toBe("/admin");
    expect(toCanonicalPath("/admin", "/admin/orders")).toBe("/admin/orders");
  });
});
