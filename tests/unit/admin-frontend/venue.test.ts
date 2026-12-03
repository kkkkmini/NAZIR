import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { AdminSeat } from "@/components/admin/api/types";
import { DEMO_RESERVE_KEYS } from "@/components/admin/demo/reserve-plan.generated";
import { LUMINA_SEATS } from "@/components/admin/venue/lumina-seats.generated";
import { bindLayout, layoutFor, LUMINA_LAYOUT_VERSION, rowEnds } from "@/components/admin/venue/layout";

const CSV = "docs/project/tracks/b-performance-data/seat-inventory.workbook-draft.csv";
const rows = readFileSync(CSV, "utf8")
  .trim()
  .split("\n")
  .slice(1)
  .map((l) => l.split(","))
  .map((c) => ({ row: c[1], number: c[2], key: c[4], col: Number(c[11]), gridRow: Number(c[12]), fill: c[13] }));

const seatFor = (key: string, row: string, number: string, i: number, o: Partial<AdminSeat> = {}): AdminSeat => ({
  id: `ss-${i}`,
  svgSeatId: key,
  rowLabel: row,
  seatNumber: number,
  seatLabel: `${row}열 ${number}번`,
  sectionName: null,
  price: "40000",
  status: "AVAILABLE",
  displayStatus: "AVAILABLE",
  hasLiveHold: false,
  holdStatus: null,
  holdExpiresAt: null,
  ...o,
});
const serverSeats = () => LUMINA_SEATS.map(([k, r, n], i) => seatFor(k, r, n, i));

describe("루미나아트홀 물리 배치 (Track B 원본 대조)", () => {
  it("생성 파일이 원본 CSV 200석과 좌표까지 일치한다", () => {
    expect(rows).toHaveLength(200);
    expect(LUMINA_SEATS).toHaveLength(200);
    const gen = new Map(LUMINA_SEATS.map(([k, r, n, c, g]) => [k, { row: r, number: n, col: c, gridRow: g }]));
    for (const r of rows) expect(gen.get(r.key)).toEqual({ row: r.row, number: r.number, col: r.col, gridRow: r.gridRow });
    expect(new Set(LUMINA_SEATS.map((s) => s[0])).size).toBe(200);
  });

  it("A~I열은 21번 열 자리에 통로가 있고, J열은 끊김 없이 이어진다", () => {
    const byRow = new Map<string, number[]>();
    for (const [, r, , c] of LUMINA_SEATS) byRow.set(r, [...(byRow.get(r) ?? []), c]);
    for (const r of "ABCDEFGHI") {
      const cols = byRow.get(r)!;
      expect(cols, `${r}열`).not.toContain(21);
      expect(cols.some((c) => c < 21) && cols.some((c) => c > 21), `${r}열 좌우 블록`).toBe(true);
    }
    const j = [...byRow.get("J")!].sort((a, b) => a - b);
    for (let i = 1; i < j.length; i++) expect(j[i] - j[i - 1]).toBe(1);
  });

  it("A열이 무대(위쪽)에 가장 가깝고 번호는 왼쪽에서 오른쪽으로 커진다", () => {
    const grid = (row: string) => LUMINA_SEATS.find((s) => s[1] === row)![4];
    expect(grid("A")).toBeLessThan(grid("B"));
    expect(grid("I")).toBeLessThan(grid("J"));
    const a = LUMINA_SEATS.filter((s) => s[1] === "A").sort((x, y) => Number(x[2]) - Number(y[2]));
    for (let i = 1; i < a.length; i++) expect(a[i][3]).toBeGreaterThan(a[i - 1][3]);
  });

  it("데모 예비 사석 29석은 원본 기본 시트 회색 좌석과 같다", () => {
    const gray = rows.filter((r) => r.fill === "GRAY").map((r) => r.key).sort();
    expect(gray).toHaveLength(29);
    expect([...DEMO_RESERVE_KEYS].sort()).toEqual(gray);
  });
});

describe("bindLayout — 실패 시 닫힘", () => {
  it("버전과 좌석 키가 맞으면 모든 위치에 서버 좌석을 붙인다", () => {
    const b = bindLayout(LUMINA_LAYOUT_VERSION, serverSeats());
    expect(b.ok).toBe(true);
    if (b.ok) {
      expect(b.cells).toHaveLength(200);
      expect(b.missing).toBe(0);
      expect(rowEnds(b.cells).map((e) => e.row)).toEqual([..."ABCDEFGHIJ"]);
    }
  });
  it("모르는 버전·빈 좌석·중복·배치에 없는 키는 배치도를 쓰지 않는다", () => {
    expect(bindLayout("other-version", serverSeats())).toEqual({ ok: false, reason: "UNKNOWN_VERSION" });
    expect(bindLayout(null, serverSeats())).toEqual({ ok: false, reason: "UNKNOWN_VERSION" });
    expect(bindLayout(LUMINA_LAYOUT_VERSION, [])).toEqual({ ok: false, reason: "EMPTY" });
    const dupKey = serverSeats();
    dupKey[1] = { ...dupKey[1], svgSeatId: dupKey[0].svgSeatId };
    expect(bindLayout(LUMINA_LAYOUT_VERSION, dupKey)).toEqual({ ok: false, reason: "DUPLICATE_KEY" });
    const dupId = serverSeats();
    dupId[1] = { ...dupId[1], id: dupId[0].id };
    expect(bindLayout(LUMINA_LAYOUT_VERSION, dupId)).toEqual({ ok: false, reason: "DUPLICATE_SEAT_ID" });
    expect(bindLayout(LUMINA_LAYOUT_VERSION, [...serverSeats(), seatFor("seat-z-99", "Z", "99", 999)])).toEqual({ ok: false, reason: "UNEXPECTED_KEY" });
  });
  it("서버 좌석이 일부 없으면 그 위치는 빈칸(좌석 없음)으로만 둔다", () => {
    const b = bindLayout(LUMINA_LAYOUT_VERSION, serverSeats().slice(0, 190));
    expect(b.ok && b.missing).toBe(10);
    expect(layoutFor(LUMINA_LAYOUT_VERSION)?.seats).toHaveLength(200);
  });
});
