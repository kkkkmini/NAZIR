import { describe, expect, it } from "vitest";
import type { SqlExecutor } from "@/server/db/sql";
import { readCredentials, normalizeOrderId, requireOrderListSubject, requireOrderReadAccess, type ReadCredentials } from "@/server/booking/order-read-access";

const order = "11111111-1111-1111-1111-111111111111";
const subject = "22222222-2222-2222-2222-222222222222";
const c: ReadCredentials = { bindingHash: "binding", identityHash: "identity", accessHash: "access" };
const session = { id: "s", purpose: "LOOKUP", identity_subject_id: subject, identity_verification_id: "v", remaining_ms: 1000 };
function scripted(...responses: unknown[][]) {
  const calls: { sql: string; params: unknown[] }[] = [];
  const tx: SqlExecutor = async <T>(sql: string, params: unknown[]) => {
    calls.push({ sql, params });
    if (!responses.length) throw new Error("unexpected SQL");
    return responses.shift() as T[];
  };
  return { tx, calls };
}
describe("order read access", () => {
  it("normalizes UUID and rejects invalid IDs", () => {
    expect(normalizeOrderId("AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA")).toBe("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    expect(() => normalizeOrderId("not-id")).toThrow();
  });
  it("rejects missing binding", () => expect(() => readCredentials(null)).toThrow());
  it("rejects duplicate binding", () => {
    const t = "a".repeat(43);
    expect(() => readCredentials("__Host-nz_bind=" + t + "; __Host-nz_bind=" + t)).toThrow();
  });
  it("hashes tokens and selects only this order's cookie", () => {
    const t = "a".repeat(43);
    const result = readCredentials("__Host-nz_bind=" + t + "; __Host-nz_idv=" + t + "; __Host-nz_oa_1111111111111111=" + t, order);
    expect(result.bindingHash).toMatch(/^[a-f0-9]{64}$/);
    expect(result.identityHash).toBe(result.bindingHash);
    expect(result.accessHash).toBe(result.bindingHash);
  });
  it.each(["BOOKING", "LOOKUP"])("allows %s to list own orders", async purpose => {
    const { tx } = scripted([{ ...session, purpose }]);
    await expect(requireOrderListSubject(tx, c)).resolves.toBe(subject);
  });
  it("does not allow an order token to list orders", async () => {
    const { tx, calls } = scripted();
    await expect(requireOrderListSubject(tx, { ...c, identityHash: null })).rejects.toMatchObject({ code: "IDENTITY_SESSION_REQUIRED" });
    expect(calls).toHaveLength(0);
  });
  it("allows subject-owned order", async () => {
    const { tx, calls } = scripted([session], [{ id: order }]);
    await expect(requireOrderReadAccess(tx, c, order)).resolves.toBe("LOOKUP");
    expect(calls[1].params).toEqual([order, subject]);
  });
  it("does not expose another subject's order", async () => {
    const { tx } = scripted([session], []);
    await expect(requireOrderReadAccess(tx, { ...c, accessHash: null }, order)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("allows order-bound access without identity session", async () => {
    const { tx, calls } = scripted([{ id: "access-session" }]);
    await expect(requireOrderReadAccess(tx, { ...c, identityHash: null }, order)).resolves.toBe("ORDER_ACCESS");
    expect(calls[0].params).toEqual([order, c.accessHash, c.bindingHash]);
    expect(calls[0].sql).toContain("expires_at > now()");
    expect(calls[0].sql).toContain("status = 'ACTIVE'");
  });
  it("rejects expired, revoked, or unrelated access token", async () => {
    const { tx } = scripted([], []);
    await expect(requireOrderReadAccess(tx, { ...c, identityHash: null }, order)).rejects.toMatchObject({ code: "IDENTITY_SESSION_REQUIRED" });
  });
  it("rejects copied order token", async () => {
    const { tx } = scripted([], [{ id: "copied" }]);
    await expect(requireOrderReadAccess(tx, { ...c, identityHash: null }, order)).rejects.toMatchObject({ code: "BROWSER_BINDING_MISMATCH" });
  });
  it("allows valid order access after identity expires", async () => {
    const { tx } = scripted([], [{ n: 0 }], [{ id: "access-session" }]);
    await expect(requireOrderReadAccess(tx, c, order)).resolves.toBe("ORDER_ACCESS");
  });
  it("does not swallow database errors", async () => {
    const tx: SqlExecutor = async () => { throw new Error("db down"); };
    await expect(requireOrderReadAccess(tx, c, order)).rejects.toThrow("db down");
  });
});
