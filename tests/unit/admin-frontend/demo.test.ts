import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminMe } from "@/components/admin/api/client";
import { createDemoApi } from "@/components/admin/demo/api";
import { createDemoStore, DEMO_ADMINS, DEMO_PRICE, DEMO_SESSION_STARTS } from "@/components/admin/demo/data";
import { adminDemoEnabled } from "@/components/admin/demo/gate";
import { seatCounts } from "@/components/admin/model/seats";

const NOW = Date.parse("2027-02-01T03:00:00.000Z");
const asRole = (role: AdminMe["role"]): AdminMe => {
  const a = DEMO_ADMINS.find((x) => x.role === role)!;
  return { id: a.id, name: a.name, role: a.role };
};
function setup(role: AdminMe["role"] = "SUPER_ADMIN") {
  const store = createDemoStore(NOW);
  let me = asRole(role);
  const api = createDemoApi({ store, me: () => me, latency: 0, now: () => NOW });
  return { store, api, setRole: (r: AdminMe["role"]) => (me = asRole(r)) };
}

describe("데모 게이트 — 운영 빌드에서 열리지 않음", () => {
  it("운영(production)에서는 어떤 설정으로도 열리지 않는다", () => {
    expect(adminDemoEnabled({ VERCEL_ENV: "production" })).toBe(false);
    expect(adminDemoEnabled({ VERCEL_ENV: "production", NAZIR_ADMIN_DEMO: "on", NAZIR_RUNTIME_ENV: "local" })).toBe(false);
  });
  it("프리뷰·로컬·테스트에서만 열리고, 끄는 스위치가 있다", () => {
    expect(adminDemoEnabled({ VERCEL_ENV: "preview" })).toBe(true);
    expect(adminDemoEnabled({ VERCEL_ENV: "preview", NAZIR_ADMIN_DEMO: "off" })).toBe(false);
    expect(adminDemoEnabled({ NAZIR_RUNTIME_ENV: "local" })).toBe(true);
    expect(adminDemoEnabled({ NAZIR_RUNTIME_ENV: "test" })).toBe(true);
    expect(adminDemoEnabled({})).toBe(false);
    expect(adminDemoEnabled({ NAZIR_RUNTIME_ENV: "production" })).toBe(false);
    expect(adminDemoEnabled({ VERCEL_ENV: "development" })).toBe(false);
  });
});

describe("데모 데이터 구성", () => {
  it("나지르 6회차 · 회차당 200석 · 40,000원 · 결정적 생성", async () => {
    const { api, store } = setup();
    expect(store.sessions).toHaveLength(6);
    expect(store.sessions.map((s) => Date.parse(s.startsAt))).toEqual(DEMO_SESSION_STARTS.map((s) => Date.parse(s)));
    for (const s of store.sessions) {
      const seats = (await api.sessionSeats(s.id)).seats;
      expect(seats).toHaveLength(200);
      expect(new Set(seats.map((x) => x.price))).toEqual(new Set([String(DEMO_PRICE)]));
    }
    expect(JSON.stringify(createDemoStore(NOW).orders)).toBe(JSON.stringify(createDemoStore(NOW).orders));
  });
  it("미개방 회차는 예비 사석 29석, 일반 판매 후보 171석", async () => {
    const { api, store } = setup();
    const seats = (await api.sessionSeats(store.sessions[0].id)).seats;
    const c = seatCounts(seats);
    expect(c.RESERVE).toBe(29);
    expect(c.sellable).toBe(171);
  });
  it("검수 상태가 모두 들어 있다(점유·판매·차단·매진 임박·결제 확인 중·환불 단계·사안·Sheets 실패)", async () => {
    const { api, store } = setup();
    const all = await Promise.all(store.sessions.map((s) => api.sessionSeats(s.id)));
    const counts = all.map((x) => seatCounts(x.seats));
    expect(counts.some((c) => c.HELD > 0)).toBe(true);
    expect(counts.some((c) => c.BLOCKED > 0)).toBe(true);
    expect(counts.some((c) => c.AVAILABLE <= 10)).toBe(true);
    const statuses = new Set(store.orders.map((o) => o.status));
    for (const s of ["PAID", "PENDING", "PAYMENT_UNKNOWN", "CANCELED", "EXPIRED", "REVIEW_REQUIRED"]) expect(statuses, s).toContain(s);
    const refunds = new Set(store.refunds.map((r) => r.status));
    for (const s of ["REQUESTED", "VERIFYING", "COMPLETED", "WITHDRAWN"]) expect(refunds, s).toContain(s);
    expect(store.cases.length).toBeGreaterThan(0);
    expect(store.outbox.some((o) => o.status === "DEAD")).toBe(true);
    expect(store.audit.length).toBeGreaterThan(0);
  });
  it("실제 개인정보처럼 보이는 값이 없다(번호 010-0000-xxxx, 주문번호 DEMO-)", () => {
    const { store } = setup();
    for (const o of store.orders) {
      expect(o.rawPhone).toMatch(/^010-0000-\d{4}$/);
      expect(o.orderNumber).toMatch(/^DEMO-/);
      expect(o.customerPhone).not.toContain(o.rawPhone.slice(0, 8));
    }
    for (const o of store.orders) expect(o.id.startsWith("d")).toBe(true);
  });
});

describe("데모 API — 외부 호출 없음·서버 규칙 재현", () => {
  const fetchSpy = vi.fn();
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchSpy);
  });
  afterEach(() => {
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    fetchSpy.mockReset();
  });

  it("판매 완료·임시 점유 좌석은 차단할 수 없고, 같은 상태는 changed:false", async () => {
    const { api, store } = setup();
    const seats = (await api.sessionSeats(store.sessions[0].id)).seats;
    const sold = seats.find((s) => s.status === "SOLD")!;
    await expect(api.blockSeat(sold.id)).rejects.toMatchObject({ status: 409, code: "INVALID_STATE_TRANSITION", details: { reason: "SOLD" } });
    const held = seats.find((s) => s.displayStatus === "HELD")!;
    await expect(api.blockSeat(held.id)).rejects.toMatchObject({ status: 409, details: { reason: "LIVE_HOLD" } });
    const open = seats.find((s) => s.status === "AVAILABLE" && s.displayStatus === "AVAILABLE" && !s.reserve)!;
    expect(await api.blockSeat(open.id)).toMatchObject({ changed: true });
    expect(await api.blockSeat(open.id)).toMatchObject({ changed: false });
    expect(await api.unblockSeat(open.id)).toMatchObject({ changed: true });
  });

  it("환불: 접수 없이 승인 불가 → 접수 → 승인 → PG 실행 기록 → 후보 선택 검증", async () => {
    const { api, store } = setup();
    const r = store.refunds.find((x) => x.status === "REQUESTED" && !x.intake && x.refundType === "SEAT")!;
    await expect(api.refundApprove(r.id)).rejects.toMatchObject({ details: { reason: "INTAKE_REQUIRED" } });
    await api.refundIntake(r.id, { receivedAt: new Date(NOW).toISOString(), channel: "KAKAO_CHANNEL", physicalStatus: "NOT_COLLECTED_CONFIRMED", customerVerified: true });
    expect(await api.refundApprove(r.id)).toMatchObject({ changed: true });

    const v = store.refunds.find((x) => x.status === "VERIFYING" && x.candidates.length > 1)!;
    const first = await api.refundVerify(v.id);
    expect(first.kind).toBe("SELECT_CANDIDATE");
    const picked = await api.refundVerify(v.id, v.candidates[0]);
    expect(picked.kind).not.toBe("SELECT_CANDIDATE");
  });

  it("권한: 운영 담당자는 감사 로그 조회 가능, 환불 승인 불가(403)", async () => {
    const { api, store, setRole } = setup("STAFF");
    const r = store.refunds.find((x) => x.status === "REQUESTED")!;
    await expect(api.refundApprove(r.id)).rejects.toMatchObject({ status: 403, code: "ADMIN_PERMISSION_DENIED" });
    await expect(api.auditLogs({ limit: 10 })).resolves.toMatchObject({ items: expect.any(Array) });
    setRole("SUPER_ADMIN");
    await expect(api.auditLogs({ limit: 10 })).resolves.toMatchObject({ items: expect.any(Array) });
  });

  it("로그인·MFA는 데모에서 지원하지 않는다(실제 인증 흐름을 흉내 내지 않음)", async () => {
    const { api } = setup();
    await expect(api.login({ email: "a@b.c", password: "x" })).rejects.toMatchObject({ code: "DEMO_UNSUPPORTED" });
    await expect(api.mfaBegin("x")).rejects.toMatchObject({ code: "DEMO_UNSUPPORTED" });
  });

  it("운영 현황 집계: 예매율 분모는 판매 개방 좌석, 금액 구분", async () => {
    const { api } = setup();
    const s = await api.ops.summary();
    expect(s.sessions).toHaveLength(6);
    expect(s.soldTickets).toBe(s.sessions.reduce((a, x) => a + x.sold, 0));
    expect(s.openSeats).toBe(s.sessions.reduce((a, x) => a + x.openSeats, 0));
    for (const x of s.sessions) expect(x.sold + x.held + x.available + x.reserveClosed + x.blocked).toBe(x.total);
    expect(Number(s.netPaid)).toBe(Number(s.approvedTotal) - Number(s.refundedTotal));
    expect(Number(s.ticketSales)).toBe(s.soldTickets * 40000);
    expect(s.services.every((v) => ["OK", "WARN", "DOWN", "UNKNOWN"].includes(v.state))).toBe(true);
  });
});

describe("데모 코드 격리(정적 검사)", () => {
  const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]));
  it("데모 모듈은 fetch·외부 서비스·서버 코드를 쓰지 않는다", () => {
    for (const f of files("src/components/admin/demo")) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/\bfetch\(|XMLHttpRequest|sendBeacon|localStorage|sessionStorage|@\/server|from "\.\.\/\.\.\/\.\.\/server/);
    }
  });
  it("실서버 콘솔(console 라우트)은 데모 모듈을 가져오지 않는다", () => {
    for (const f of files("src/app/admin/(console)")) expect(readFileSync(f, "utf8"), f).not.toMatch(/admin\/demo|\.\.\/demo/);
    for (const f of ["src/components/admin/shell/admin-shell.tsx", "src/components/admin/api/context.tsx", "src/components/admin/api/endpoints.ts", "src/components/admin/api/client.ts"])
      expect(readFileSync(f, "utf8"), f).not.toMatch(/from "\.\.\/demo|demo\/(api|data)/);
  });
  it("데모 라우트는 서버에서 게이트를 확인한 뒤에만 렌더링한다", () => {
    const layout = readFileSync("src/app/admin/demo/layout.tsx", "utf8");
    expect(layout).toMatch(/adminDemoEnabled\(/);
    expect(layout).toMatch(/notFound\(\)/);
    expect(layout).toMatch(/noindex|index: false/);
  });
});
