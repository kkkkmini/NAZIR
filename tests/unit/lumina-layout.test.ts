import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LUMINA_SEATS } from "@/components/seats/venue/lumina-seats.generated";
import { LUMINA_LAYOUT_VERSION, bindLayout, layoutFor } from "@/components/seats/venue/venue-layout";
import type { SeatView } from "@/server/seats/seat-types";

/** A-1 루미나아트홀 배치도(Track B d6db598) — 물리 배치와 서버 좌석의 fail-closed 연결. */
const CSV = join(__dirname, "..", "..", "docs", "project", "tracks", "b-performance-data", "seat-inventory.workbook-draft.csv");
function csvRows() {
  const [head, ...rows] = readFileSync(CSV, "utf8").trim().split(/\r?\n/);
  const cols = head.split(",");
  return rows.map((r) => Object.fromEntries(r.split(",").map((v, i) => [cols[i], v])));
}

const layout = layoutFor(LUMINA_LAYOUT_VERSION)!;
const seatFor = (key: string, i: number): SeatView => ({ sessionSeatId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, svgSeatId: key, section: null, row: null, number: "1", label: key, price: 40000, state: "AVAILABLE" });
const all = () => layout.seats.map((s, i) => seatFor(s.key, i));

describe("Lumina layout data", () => {
  it("200 unique seat keys, A–J rows", () => {
    expect(LUMINA_SEATS).toHaveLength(200);
    expect(new Set(LUMINA_SEATS.map((s) => s[0])).size).toBe(200);
    expect([...new Set(LUMINA_SEATS.map((s) => s[1]))].sort()).toEqual(["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"]);
  });
  it("D21·F22 exist; I20·J15 do not (workbook)", () => {
    const has = (row: string, n: string) => LUMINA_SEATS.some((s) => s[1] === row && s[2] === n);
    expect(has("D", "21")).toBe(true);
    expect(has("F", "22")).toBe(true);
    expect(has("I", "20")).toBe(false);
    expect(has("J", "15")).toBe(false);
  });
  it("generated file equals the Track B CSV (key, row, number)", () => {
    const rows = csvRows();
    expect(rows).toHaveLength(200);
    const gen = new Map(LUMINA_SEATS.map((s) => [s[0], `${s[1]}:${s[2]}`]));
    for (const r of rows) expect(gen.get(r.proposed_svg_seat_id)).toBe(`${r.row_label}:${r.seat_number}`);
  });
  it("no two seats share a grid cell", () => {
    expect(new Set(LUMINA_SEATS.map((s) => `${s[3]}:${s[4]}`)).size).toBe(200);
  });
});

describe("bindLayout — fail closed", () => {
  it("binds all 200 server seats by key", () => {
    const r = bindLayout(LUMINA_LAYOUT_VERSION, all());
    expect(r.ok && r.cells.length === 200 && r.missing === 0).toBe(true);
  });
  it("missing server seats are drawn as not-for-sale (never invented)", () => {
    const r = bindLayout(LUMINA_LAYOUT_VERSION, all().slice(0, 171));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.missing).toBe(29);
      expect(r.cells.filter((c) => c.seat).length).toBe(171);
    }
  });
  it("unknown / null version is refused", () => {
    expect(bindLayout("lumina-other", all())).toEqual({ ok: false, reason: "UNKNOWN_VERSION" });
    expect(bindLayout(null, all())).toEqual({ ok: false, reason: "UNKNOWN_VERSION" });
  });
  it("empty, duplicate key, duplicate seat id, unexpected key are refused", () => {
    expect(bindLayout(LUMINA_LAYOUT_VERSION, [])).toEqual({ ok: false, reason: "EMPTY" });
    const s = all();
    expect(bindLayout(LUMINA_LAYOUT_VERSION, [...s, { ...s[0], sessionSeatId: "x" }])).toEqual({ ok: false, reason: "DUPLICATE_KEY" });
    expect(bindLayout(LUMINA_LAYOUT_VERSION, [s[0], { ...s[1], sessionSeatId: s[0].sessionSeatId }])).toEqual({ ok: false, reason: "DUPLICATE_SEAT_ID" });
    expect(bindLayout(LUMINA_LAYOUT_VERSION, [...s.slice(1), seatFor("seat-z-99", 999)])).toEqual({ ok: false, reason: "UNEXPECTED_KEY" });
  });
  it("server price/state travel unchanged; order uses sessionSeatId", () => {
    const s = all();
    s[3] = { ...s[3], state: "SOLD", price: 40000 };
    const r = bindLayout(LUMINA_LAYOUT_VERSION, s);
    if (!r.ok) throw new Error("bind failed");
    const c = r.cells.find((x) => x.key === s[3].svgSeatId)!;
    expect(c.seat).toBe(s[3]);
  });
});

describe("stage extent (original seat-guide photo)", () => {
  it("spans from the C3 column to the C21 column, covering all of row A and B", () => {
    const l = layoutFor(LUMINA_LAYOUT_VERSION)!;
    expect(l.stage).toEqual({ from: 11, to: 30 });
    for (const s of l.seats.filter((x) => x.row === "A" || x.row === "B")) {
      expect(s.col).toBeGreaterThanOrEqual(l.stage.from);
      expect(s.col).toBeLessThanOrEqual(l.stage.to);
    }
    // 사진상 무대 오른쪽 끝은 A16 바깥(A15에서 끝나지 않는다).
    expect(l.stage.to).toBeGreaterThan(l.seats.find((x) => x.key === "seat-a-16")!.col);
  });
});
