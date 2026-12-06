import { describe, expect, it } from "vitest";
import { boundedCount, formatDateTime, formatSessionTime, formatWon, kstLocalToIso, nowKstLocal, reasonError, safeNextPath, sumAmounts } from "@/components/admin/model/format";

describe("admin format", () => {
  it("formats integer won strings exactly without float rounding", () => {
    expect(formatWon("1234567")).toBe("1,234,567원");
    expect(formatWon("9007199254740993")).toBe("9,007,199,254,740,993원");
    expect(formatWon(0)).toBe("0원");
    expect(formatWon(null)).toBe("—");
    expect(formatWon("12.5")).toBe("12.5");
  });

  it("sums exact integer amounts and refuses non-integers", () => {
    expect(sumAmounts(["9007199254740993", "1"])).toBe("9007199254740994");
    expect(sumAmounts(["1", null])).toBeNull();
  });

  it("formats times in KST regardless of host timezone", () => {
    expect(formatDateTime("2026-12-25T10:30:00.000Z")).toBe("2026-12-25 19:30");
    expect(formatDateTime("2026-12-31T15:00:05.000Z", true)).toBe("2027-01-01 00:00:05");
    expect(formatDateTime("garbage")).toBe("—");
    expect(formatSessionTime("2026-12-25T10:30:00.000Z")).toMatch(/^12월 25일 \(.\) 19:30$/);
  });

  it("converts datetime-local KST to the canonical UTC ISO string the server requires", () => {
    const iso = kstLocalToIso("2026-12-03T09:05");
    expect(iso).toBe("2026-12-03T00:05:00.000Z");
    expect(new Date(iso!).toISOString()).toBe(iso);
    expect(kstLocalToIso("2026-02-30T10:00")).toBeNull();
    expect(kstLocalToIso("2026-12-03 09:05")).toBeNull();
    expect(nowKstLocal(new Date("2026-12-03T00:05:00.000Z"))).toBe("2026-12-03T09:05");
  });

  it("mirrors server reason rules (1-300 chars, no control characters)", () => {
    expect(reasonError("   ")).not.toBeNull();
    expect(reasonError("a".repeat(300))).toBeNull();
    expect(reasonError("a".repeat(301))).not.toBeNull();
    expect(reasonError("line\nbreak")).not.toBeNull();
    expect(reasonError("고객 요청으로 재전송")).toBeNull();
  });

  it("only allows same-site /admin return paths after login", () => {
    expect(safeNextPath("/admin/orders?status=PAID")).toBe("/admin/orders?status=PAID");
    expect(safeNextPath("/admin")).toBe("/admin");
    for (const bad of ["https://evil.example/admin", "//evil.example", "/admin\\..\\x", "/administrator", "/admin/login?next=/x", "/shows", null, "/admin\u0000"]) {
      expect(safeNextPath(bad)).toBe("/admin");
    }
  });

  it("never extrapolates totals from a partial page", () => {
    expect(boundedCount({ items: [1, 2, 3], hasMore: false })).toBe("3건");
    expect(boundedCount({ items: new Array(100).fill(0), hasMore: true })).toBe("100건 이상");
  });
});
