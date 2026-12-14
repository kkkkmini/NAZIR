import { describe, expect, it } from "vitest";
import type { AdminSeat, AuditRow, OrderDetail, OrderItem, PaymentRow, RefundRow } from "@/components/admin/api/types";
import { describeError, outcomeUncertain } from "@/components/admin/model/errors";
import { AdminApiError } from "@/components/admin/api/client";
import { can, type Capability } from "@/components/admin/model/permissions";
import { buildSeatRefund, excessAmountError, refundActions, refundSteps, refundableBalance, seatItemEligibility, seatRefundTotal } from "@/components/admin/model/refund";
import { canChangeSeat, seatBookingSummary, seatCounts, seatGrid, summarizeResults } from "@/components/admin/model/seats";

const pay = (o: Partial<PaymentRow> = {}): PaymentRow => ({
  id: "pay-1", orderId: "ord-1", provider: "TOSS", status: "SUCCEEDED", role: "PRIMARY", methodType: "CARD", requestedAmount: "300000", approvedAmount: "300000",
  refundedAmount: "0", currency: "KRW", cardCompany: null, easyPayProvider: null, approvedAt: null, createdAt: "2026-12-01T00:00:00.000Z", lastVerifiedAt: null, ...o,
});
const refund = (o: Partial<RefundRow> = {}): RefundRow => ({
  id: "ref-1", orderId: "ord-1", paymentId: "pay-1", refundType: "SEAT", totalAmount: "100000", status: "REQUESTED", provider: "TOSS",
  verifiedAt: null, completedAt: null, createdAt: "2026-12-02T00:00:00.000Z", ...o,
});
const item = (id: string, o: Partial<OrderItem> = {}): OrderItem => ({
  id, sessionSeatId: `ss-${id}`, price: "100000", seatLabel: `VIP A열 ${id}번`, svgSeatId: `VIP-A-${id}`, holdStatus: "CONVERTED", holdEndedAt: null,
  ticketId: `t-${id}`, ticketNumber: `T-${id}`, ticketStatus: "ISSUED", ...o,
});
const order = (o: Partial<OrderDetail> = {}): OrderDetail => ({
  id: "ord-1", orderNumber: "NZ-202612-000001", sessionId: "ses-1", status: "PAID", totalAmount: "300000", currency: "KRW", createdAt: "2026-12-01T00:00:00.000Z",
  holdExpiresAt: null, paidAt: "2026-12-01T00:01:00.000Z", customerName: "김*", customerPhone: "***-****-1234",
  items: [item("1"), item("2"), item("3", { ticketStatus: "USED" })], payments: [pay()], refunds: [], logs: [], ...o,
});
const audit = (action: string, targetId = "ref-1"): AuditRow => ({ id: action, adminId: "adm", action, targetType: "REFUND", targetId, createdAt: "2026-12-02T00:00:00.000Z" });
const staff = (c: Capability) => can("STAFF", c);
const superAdmin = (c: Capability) => can("SUPER_ADMIN", c);

describe("refund model (Phase 1)", () => {
  it("computes refundable balance like the server budget check", () => {
    const refunds = [refund({ totalAmount: "100000", status: "COMPLETED" }), refund({ id: "r2", totalAmount: "50000", status: "VERIFYING" }), refund({ id: "r3", totalAmount: "90000", status: "WITHDRAWN" })];
    expect(refundableBalance(pay(), refunds)).toBe(BigInt(150000));
    expect(refundableBalance(pay({ status: "UNKNOWN" }), [])).toBeNull();
  });

  it("builds seat refunds at full seat price only and limits to issued tickets", () => {
    const o = order();
    expect(seatItemEligibility(o, o.items[0])).toEqual({ ok: true });
    expect(seatItemEligibility(o, o.items[2])).toMatchObject({ ok: false });
    expect(seatItemEligibility(order({ status: "REFUNDED" }), o.items[0])).toMatchObject({ ok: false });
    const body = buildSeatRefund(o, { paymentId: "pay-1", itemIds: ["1", "2"], reason: "  고객 요청  " });
    expect(body).toEqual({ paymentId: "pay-1", refundType: "SEAT", items: [{ orderItemId: "1", amount: 100000 }, { orderItemId: "2", amount: 100000 }], reason: "고객 요청" });
    expect(seatRefundTotal(o, ["1", "2"])).toBe("200000");
    expect(() => buildSeatRefund(o, { paymentId: "pay-1", itemIds: [], reason: "x" })).toThrow();
    expect(() => buildSeatRefund(o, { paymentId: "pay-1", itemIds: ["nope"], reason: "x" })).toThrow();
  });

  it("validates excess refund amounts against the balance", () => {
    expect(excessAmountError("1000", BigInt(5000))).toBeNull();
    expect(excessAmountError("6000", BigInt(5000))).not.toBeNull();
    expect(excessAmountError("0", null)).not.toBeNull();
    expect(excessAmountError("1.5", null)).not.toBeNull();
  });

  it("shows unknown steps when the audit trail is not readable (STAFF) and does not guess", () => {
    const steps = refundSteps(refund(), null);
    expect(steps.map((s) => [s.key, s.state])).toEqual([["REQUEST", "done"], ["INTAKE", "unknown"], ["APPROVE", "unknown"], ["PG_EXECUTED", "todo"], ["VERIFY", "todo"]]);
    // STAFF: 접수 기록·철회만(승인·PG 실행 기록은 최고 관리자 권한)
    expect(refundActions(refund(), steps, staff)).toEqual(["INTAKE", "WITHDRAW"]);
  });

  it("enforces intake → approve → PG executed order for SUPER_ADMIN using the audit trail", () => {
    let steps = refundSteps(refund(), []);
    expect(steps.find((s) => s.key === "INTAKE")?.state).toBe("current");
    expect(refundActions(refund(), steps, superAdmin)).toEqual(["INTAKE", "WITHDRAW"]);
    steps = refundSteps(refund(), [audit("SEAT_REFUND_INTAKE")]);
    expect(refundActions(refund(), steps, superAdmin)).toEqual(["APPROVE", "WITHDRAW"]);
    steps = refundSteps(refund(), [audit("SEAT_REFUND_INTAKE"), audit("REFUND_APPROVE")]);
    expect(refundActions(refund(), steps, superAdmin)).toEqual(["PG_EXECUTED", "WITHDRAW"]);
    // 다른 환불의 기록은 무시
    steps = refundSteps(refund(), [audit("SEAT_REFUND_INTAKE", "other"), audit("REFUND_APPROVE", "other")]);
    expect(refundActions(refund(), steps, superAdmin)).toEqual(["INTAKE", "WITHDRAW"]);
  });

  it("excess refunds skip intake; verifying refunds only allow verification", () => {
    const ex = refund({ refundType: "PAYMENT_EXCESS" });
    expect(refundSteps(ex, []).some((s) => s.key === "INTAKE")).toBe(false);
    expect(refundActions(ex, refundSteps(ex, []), superAdmin)).toEqual(["APPROVE", "WITHDRAW"]);
    const v = refund({ status: "VERIFYING" });
    expect(refundActions(v, refundSteps(v, null), staff)).toEqual(["VERIFY"]);
    const done = refund({ status: "COMPLETED" });
    expect(refundActions(done, refundSteps(done, null), superAdmin)).toEqual([]);
  });
});

const seat = (id: string, o: Partial<AdminSeat> = {}): AdminSeat => ({
  id, status: "AVAILABLE", price: "100000", svgSeatId: `S-${id}`, sectionName: "VIP", rowLabel: "A", seatNumber: id, seatLabel: null,
  holdStatus: null, holdExpiresAt: null, displayStatus: "AVAILABLE", hasLiveHold: false, ...o,
});

describe("seat model", () => {
  it("groups real seats by section/row with natural number order and loses none", () => {
    const seats = [seat("10"), seat("2"), seat("1", { rowLabel: "B" }), seat("3", { sectionName: "R" })];
    const grid = seatGrid(seats);
    expect(grid.map((s) => s.name)).toEqual(["VIP", "R"]);
    expect(grid[0].rows[0].seats.map((s) => s.seatNumber)).toEqual(["2", "10"]);
    expect(grid.flatMap((s) => s.rows.flatMap((r) => r.seats)).length).toBe(seats.length);
  });

  it("counts by display status", () => {
    const c = seatCounts([seat("1"), seat("2", { status: "SOLD", displayStatus: "SOLD" }), seat("3", { displayStatus: "HELD", hasLiveHold: true })]);
    expect(c).toEqual({ AVAILABLE: 1, HELD: 1, SOLD: 1, BLOCKED: 0, RESERVE: 0, INVITATION: 0, total: 3, sellable: 3 });
  });

  it("counts invitation allocations separately and paid walk-ins as sold without allowing reopen", () => {
    const invited=seat("1",{status:"BLOCKED",displayStatus:"BLOCKED",fieldKind:"INVITATION"});
    const walkIn=seat("2",{status:"BLOCKED",displayStatus:"BLOCKED",fieldKind:"WALK_IN"});
    expect(seatCounts([invited,walkIn])).toMatchObject({INVITATION:1,SOLD:1,BLOCKED:0,total:2,sellable:1});
    expect(canChangeSeat(invited,"UNBLOCK").ok).toBe(false);
    expect(canChangeSeat(walkIn,"UNBLOCK").ok).toBe(false);
  });

  it("refuses to change sold or held seats and only unblocks blocked seats", () => {
    expect(canChangeSeat(seat("1", { status: "SOLD", displayStatus: "SOLD" }), "BLOCK").ok).toBe(false);
    expect(canChangeSeat(seat("1", { displayStatus: "HELD", hasLiveHold: true }), "BLOCK").ok).toBe(false);
    expect(canChangeSeat(seat("1"), "BLOCK")).toEqual({ ok: true });
    expect(canChangeSeat(seat("1", { hasLiveHold: true }), "BLOCK")).toMatchObject({ ok: true, note: expect.any(String) });
    expect(canChangeSeat(seat("1"), "UNBLOCK").ok).toBe(false);
    expect(canChangeSeat(seat("1", { status: "BLOCKED", displayStatus: "BLOCKED" }), "UNBLOCK")).toEqual({ ok: true });
    expect(canChangeSeat(seat("1", { status: "BLOCKED", displayStatus: "BLOCKED" }), "BLOCK").ok).toBe(false);
  });

  it("summarizes batch results by server outcome", () => {
    expect(summarizeResults([{ seatId: "1", ok: true, changed: true }, { seatId: "2", ok: true, changed: false }, { seatId: "3", ok: false }])).toEqual({ changed: 1, unchanged: 1, failed: 1, skipped: 0, total: 3 });
  });
});

describe("error descriptions", () => {
  it("prefers server reason codes and flags uncertain outcomes", () => {
    expect(describeError(new AdminApiError(409, "INVALID_STATE_TRANSITION", "x", { reason: "SOLD" }))).toContain("판매된 좌석");
    expect(describeError(new AdminApiError(429, "RATE_LIMITED", "too many", {}, 5))).toContain("5초");
    expect(describeError(new Error("secret internal stack"))).not.toContain("secret");
    expect(outcomeUncertain(new AdminApiError(0, "NETWORK_ERROR", ""))).toBe(true);
    expect(outcomeUncertain(new AdminApiError(409, "INVALID_STATE_TRANSITION", ""))).toBe(false);
  });
});

describe("focused seat booking summary", () => {
  const makeSeat=(id:string, state:"SOLD"|"HELD"|"AVAILABLE"="SOLD", owner:string|null="ord-1"):AdminSeat=>({id,status:state==="HELD"?"AVAILABLE":state,displayStatus:state,price:"40000",svgSeatId:id,sectionName:null,rowLabel:"B",seatNumber:id.slice(-1),seatLabel:`B열 ${id.slice(-1)}번`,holdStatus:state==="HELD"?"ACTIVE":null,holdExpiresAt:null,hasLiveHold:state==="HELD",orderId:owner});
  it("lists current owned seats, not voided or reassigned items",()=>{
    const a=makeSeat("ss-1"),b=makeSeat("ss-2"),c=makeSeat("ss-3","SOLD","another");
    expect(seatBookingSummary(order(),a,[a,b,c],"ses-1")).toEqual({labels:["B열 1번","B열 2번"],ticketStatus:"ISSUED"});
    expect(seatBookingSummary(order({items:[item("1",{ticketStatus:"VOID"}),item("2")]}),a,[a,b],"ses-1")).toBeNull();
    expect(seatBookingSummary(order(),a,[a,b],"wrong")).toBeNull();
    expect(seatBookingSummary(order({id:"wrong"}),a,[a,b],"ses-1")).toBeNull();
  });
  it("includes active and confirming holds only while still owned",()=>{
    const a=makeSeat("ss-1","HELD"),b=makeSeat("ss-2","AVAILABLE",null);
    const o=order({status:"PENDING",items:[item("1",{ticketStatus:null,holdStatus:"ACTIVE"}),item("2",{ticketStatus:null,holdStatus:"EXPIRED"})]});
    expect(seatBookingSummary(o,a,[a,b],"ses-1")).toEqual({labels:["B열 1번"],ticketStatus:null});
  });
});
