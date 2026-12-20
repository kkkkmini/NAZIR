import { describe, expect, it, vi } from "vitest";
import { AdminApiError, createAdminClient } from "@/components/admin/api/client";
import { adminApi, buildQuery } from "@/components/admin/api/endpoints";

type Call = { url: string; init: RequestInit };
function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(body === null ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}
function fakeFetch(handler: (url: string, init: RequestInit, n: number) => Response) {
  const calls: Call[] = [];
  const fn = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return handler(String(url), init ?? {}, calls.length);
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}
const err = (code: string, details: Record<string, unknown> = {}) => ({ error: { code, message: code, details } });

describe("admin API client", () => {
  it("GETs with no-store, same-origin credentials and no CSRF token", async () => {
    const f = fakeFetch(() => json(200, { items: [], limit: 50, offset: 0, hasMore: false }));
    const c = createAdminClient({ fetch: f.fetch, base: "/api/v1" });
    await adminApi(c).orders({ status: "PAID", orderNumber: "", limit: 50 });
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0].url).toBe("/api/v1/admin/orders?status=PAID&limit=50");
    expect(f.calls[0].init.cache).toBe("no-store");
    expect(f.calls[0].init.credentials).toBe("same-origin");
    expect((f.calls[0].init.headers as Record<string, string>)["X-CSRF-Token"]).toBeUndefined();
  });

  it("fetches a CSRF token once from /bootstrap and sends it with POSTs", async () => {
    const f = fakeFetch((url) => (url.endsWith("/bootstrap") ? json(200, { csrfToken: "tok-1" }) : json(200, { id: "s", status: "BLOCKED", changed: true })));
    const c = createAdminClient({ fetch: f.fetch, base: "/api/v1" });
    const api = adminApi(c);
    await Promise.all([api.blockSeat("a"), api.blockSeat("b")]);
    expect(f.calls.filter((x) => x.url.endsWith("/bootstrap"))).toHaveLength(1);
    const posts = f.calls.filter((x) => x.init.method === "POST");
    expect(posts).toHaveLength(2);
    for (const p of posts) {
      expect((p.init.headers as Record<string, string>)["X-CSRF-Token"]).toBe("tok-1");
      expect(p.init.body).toBe("{}");
    }
  });

  it("retries exactly once after CSRF_REJECTED with a fresh token", async () => {
    let tokens = 0;
    let posts = 0;
    const f = fakeFetch((url) => {
      if (url.endsWith("/bootstrap")) return json(200, { csrfToken: `tok-${++tokens}` });
      posts++;
      return json(403, err("CSRF_REJECTED"));
    });
    const c = createAdminClient({ fetch: f.fetch, base: "/api/v1" });
    await expect(adminApi(c).unblockSeat("x")).rejects.toMatchObject({ code: "CSRF_REJECTED" });
    expect(posts).toBe(2);
    expect(tokens).toBe(2);
  });

  it("sends the caller's Idempotency-Key on refund requests (same key on retry)", async () => {
    const f = fakeFetch((url) => (url.endsWith("/bootstrap") ? json(200, { csrfToken: "t" }) : json(500, err("INTERNAL_ERROR"))));
    const c = createAdminClient({ fetch: f.fetch, base: "/api/v1" });
    const body = { paymentId: "p", refundType: "PAYMENT_EXCESS" as const, amount: 100, reason: "초과 결제" };
    const key = "6f1c1b0e-8a7d-4c1e-9a55-0d5f2b3c4d5e";
    await expect(adminApi(c).createRefund("o", body, key)).rejects.toBeInstanceOf(AdminApiError);
    await expect(adminApi(c).createRefund("o", body, key)).rejects.toBeInstanceOf(AdminApiError);
    const keys = f.calls.filter((x) => x.init.method === "POST").map((x) => (x.init.headers as Record<string, string>)["Idempotency-Key"]);
    expect(keys).toEqual([key, key]);
  });

  it("distinguishes an expired session from an MFA-only endpoint on 401", async () => {
    const events: string[] = [];
    // /me 성공 → MFA 세션 필요
    let f = fakeFetch((url) => (url.endsWith("/admin/me") ? json(200, { id: "a", name: "n", role: "SUPER_ADMIN" }) : json(401, err("ADMIN_AUTH_REQUIRED"))));
    let c = createAdminClient({ fetch: f.fetch, base: "/api/v1", onSessionEvent: (e) => events.push(e) });
    await expect(adminApi(c).monitoring()).rejects.toMatchObject({ code: "MFA_SESSION_REQUIRED" });
    expect(events).toEqual(["mfa-required"]);
    // /me 도 401 → 만료
    f = fakeFetch(() => json(401, err("ADMIN_AUTH_REQUIRED")));
    c = createAdminClient({ fetch: f.fetch, base: "/api/v1", onSessionEvent: (e) => events.push(e) });
    await expect(adminApi(c).orders({})).rejects.toMatchObject({ code: "ADMIN_AUTH_REQUIRED" });
    expect(events).toEqual(["mfa-required", "expired"]);
  });

  it("does not turn login failures into session events", async () => {
    const events: string[] = [];
    const f = fakeFetch((url) => (url.endsWith("/bootstrap") ? json(200, { csrfToken: "t" }) : json(401, err("ADMIN_AUTH_REQUIRED"))));
    const c = createAdminClient({ fetch: f.fetch, base: "/api/v1", onSessionEvent: (e) => events.push(e) });
    await expect(adminApi(c).login({ email: "x@example.test", emailCode: "123456" })).rejects.toMatchObject({ status: 401 });
    expect(events).toEqual([]);
    expect(f.calls.some((x) => x.url.endsWith("/admin/me"))).toBe(false);
  });

  it("maps network failures and exposes server reason codes and Retry-After", async () => {
    const down = createAdminClient({ fetch: (async () => { throw new TypeError("offline"); }) as unknown as typeof fetch, base: "/api/v1" });
    await expect(adminApi(down).orders({})).rejects.toMatchObject({ code: "NETWORK_ERROR", status: 0 });
    const f = fakeFetch(() => json(409, err("INVALID_STATE_TRANSITION", { reason: "SOLD" }), { "retry-after": "7" }));
    const c = createAdminClient({ fetch: f.fetch, base: "/api/v1" });
    const e = await adminApi(c).sessionSeats("s").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AdminApiError);
    expect((e as AdminApiError).reason).toBe("SOLD");
    expect((e as AdminApiError).retryAfterSeconds).toBe(7);
  });

  it("builds queries from non-empty values only", () => {
    expect(buildQuery({ a: "", b: null, c: undefined, d: 0, e: "x y" })).toBe("?d=0&e=x+y");
    expect(buildQuery({})).toBe("");
  });
});

it("sends contact search only in the CSRF-protected POST body",async()=>{
 const f=fakeFetch(url=>url.endsWith("/bootstrap")?json(200,{csrfToken:"t"}):json(200,{items:[]}));
 await adminApi(createAdminClient({fetch:f.fetch,base:"/api/v1"})).orders({q:"테스트고객",limit:30,offset:0});
 const post=f.calls.find(x=>x.init.method==="POST")!;
 expect(post.url).toBe("/api/v1/admin/orders");expect(JSON.parse(String(post.init.body))).toEqual({q:"테스트고객",limit:30,offset:0});expect((post.init.headers as Record<string,string>)["X-CSRF-Token"]).toBe("t");
});
