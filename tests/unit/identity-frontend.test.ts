/**
 * Step 4 본인인증 프론트 연결: 시작 방식 판단(identity-start-mode)과 브라우저 API 클라이언트(identity-api).
 * 서버 핸들러 자체는 contract 테스트가 검증한다. 여기서는 프론트가 계약대로 호출·판단하는지만 본다(Mock 기준, NICE 아님).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { resolveIdentityStartMode } from "@/server/identity/identity-start-mode";
import {
  __resetIdentityApiForTest,
  bootstrap,
  claimVerification,
  getIdentitySession,
  asLookupSession,
  IdentityApiError,
  readClaimed,
  rememberClaimed,
  startVerification,
} from "@/components/identity/identity-api";

const mock = { kind: "mock" as const, stage: "MOCK" as const, nice: null };
const nice = { kind: "nice" as const, stage: "SANDBOX" as const, nice: null };

describe("resolveIdentityStartMode", () => {
  const LIVE = { NAZIR_IDENTITY_FLOW: "live" };
  it("keeps the existing [DEV] preview by default in local/test", () => {
    expect(resolveIdentityStartMode({ runtimeEnv: "local", identity: mock }, true, {})).toBe("dev-preview");
    expect(resolveIdentityStartMode({ runtimeEnv: "test", identity: mock }, true, {})).toBe("dev-preview");
  });
  it("uses the real API flow (Mock provider) only when opted in, in local/test, with security keys", () => {
    expect(resolveIdentityStartMode({ runtimeEnv: "local", identity: mock }, true, LIVE)).toBe("live");
    expect(resolveIdentityStartMode({ runtimeEnv: "local", identity: mock }, false, LIVE)).toBe("dev-preview");
  });
  it("never goes live in staging/production: NICE is a fail-closed placeholder and Mock is forbidden", () => {
    for (const runtimeEnv of ["staging", "production"] as const) {
      expect(resolveIdentityStartMode({ runtimeEnv, identity: nice }, true, LIVE)).toBe("not-ready");
      expect(resolveIdentityStartMode({ runtimeEnv, identity: mock }, true, LIVE)).toBe("not-ready");
    }
  });
  it("is not-ready when the runtime config is invalid", () => {
    expect(resolveIdentityStartMode(null, true, LIVE)).toBe("not-ready");
  });
});

type Call = { url: string; init: RequestInit };
let calls: Call[];
let responder: (c: Call) => Response;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const err = (code: string, status: number, message = "msg") => json({ error: { code, message, details: {} } }, status);

beforeEach(() => {
  __resetIdentityApiForTest();
  calls = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const c = { url, init };
    calls.push(c);
    return responder(c);
  });
});
afterEach(() => vi.unstubAllGlobals());

const START_OK = { verificationId: "11111111-1111-4111-8111-111111111111", purpose: "BOOKING", expiresAt: "2026-11-28T10:10:00Z", launch: { type: "redirect", url: "http://localhost:3000/identity/mock?txn=x" } };

describe("identity-api", () => {
  it("bootstraps once, sends the CSRF header, same-origin cookies, no-store, and no returnUrl", async () => {
    responder = (c) => (c.url.endsWith("/bootstrap") ? json({ csrfToken: "tok" }) : json(START_OK));
    const r = await startVerification("BOOKING");
    expect(r.launch.url).toContain("/identity/mock");
    expect(calls.map((c) => c.url)).toEqual(["/api/v1/bootstrap", "/api/v1/identity-verifications"]);
    const post = calls[1].init;
    expect(post.method).toBe("POST");
    expect((post.headers as Record<string, string>)["X-CSRF-Token"]).toBe("tok");
    expect(post.credentials).toBe("same-origin");
    expect(post.cache).toBe("no-store");
    expect(JSON.parse(post.body as string)).toEqual({ purpose: "BOOKING" });
    await bootstrap();
    expect(calls.filter((c) => c.url.endsWith("/bootstrap"))).toHaveLength(1);
  });

  it("re-bootstraps and retries once on CSRF_REJECTED, then surfaces the error", async () => {
    let posts = 0;
    responder = (c) => (c.url.endsWith("/bootstrap") ? json({ csrfToken: "t" + calls.length }) : (posts++, err("CSRF_REJECTED", 403)));
    await expect(startVerification("LOOKUP")).rejects.toMatchObject({ code: "CSRF_REJECTED", status: 403 });
    expect(posts).toBe(2);
    expect(calls.filter((c) => c.url.endsWith("/bootstrap"))).toHaveLength(2);
  });

  it("maps provider, rate limit and in-progress errors to codes without retrying", async () => {
    for (const [code, status] of [["PROVIDER_UNAVAILABLE", 503], ["RATE_LIMITED", 429], ["REQUEST_IN_PROGRESS", 409], ["RATE_LIMIT_UNAVAILABLE", 503]] as const) {
      __resetIdentityApiForTest();
      calls = [];
      responder = (c) => (c.url.endsWith("/bootstrap") ? json({ csrfToken: "t" }) : err(code, status));
      await expect(startVerification("BOOKING")).rejects.toMatchObject({ code });
      expect(calls).toHaveLength(2);
    }
  });

  it("rejects a start response without a redirect launch", async () => {
    responder = (c) => (c.url.endsWith("/bootstrap") ? json({ csrfToken: "t" }) : json({ ...START_OK, launch: { type: "popup" } }));
    await expect(startVerification("BOOKING")).rejects.toBeInstanceOf(IdentityApiError);
  });

  it("claims with an empty body once per vid, and retries only on request", async () => {
    responder = (c) => (c.url.endsWith("/bootstrap") ? json({ csrfToken: "t" }) : json({ purpose: "BOOKING", expiresAt: "2026-11-28T10:30:00Z", displayName: "홍*동" }));
    const vid = START_OK.verificationId;
    const [a, b] = await Promise.all([claimVerification(vid), claimVerification(vid)]);
    expect(a).toEqual(b);
    const claimCalls = calls.filter((c) => c.url.endsWith("/claim"));
    expect(claimCalls).toHaveLength(1);
    expect(claimCalls[0].url).toBe(`/api/v1/identity-verifications/${vid}/claim`);
    expect(claimCalls[0].init.body).toBe("{}");
    await claimVerification(vid, true);
    expect(calls.filter((c) => c.url.endsWith("/claim"))).toHaveLength(2);
  });

  it("passes claim failures through (binding mismatch / verification failed)", async () => {
    responder = (c) => (c.url.endsWith("/bootstrap") ? json({ csrfToken: "t" }) : err("BROWSER_BINDING_MISMATCH", 401));
    await expect(claimVerification("22222222-2222-4222-8222-222222222222")).rejects.toMatchObject({ code: "BROWSER_BINDING_MISMATCH" });
    responder = (c) => (c.url.endsWith("/bootstrap") ? json({ csrfToken: "t" }) : err("IDENTITY_VERIFICATION_FAILED", 422));
    await expect(claimVerification("33333333-3333-4333-8333-333333333333")).rejects.toMatchObject({ code: "IDENTITY_VERIFICATION_FAILED" });
  });

  it("reads the identity session; missing or expired → null, other errors throw", async () => {
    responder = () => json({ purpose: "LOOKUP", expiresAt: "2026-11-28T10:10:00Z", displayName: null });
    expect(await getIdentitySession()).toEqual({ purpose: "LOOKUP", expiresAt: "2026-11-28T10:10:00Z", displayName: null });
    responder = () => err("IDENTITY_SESSION_REQUIRED", 401);
    expect(await getIdentitySession()).toBeNull();
    responder = () => err("INTERNAL_ERROR", 500);
    await expect(getIdentitySession()).rejects.toMatchObject({ code: "INTERNAL_ERROR" });
  });

  it("turns a network failure into NETWORK_ERROR", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("offline");
    });
    await expect(bootstrap()).rejects.toMatchObject({ code: "NETWORK_ERROR" });
  });
});

describe("claimed-vid record (A7 refresh)", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("window", { sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } });
  });
  it("is empty until a claim succeeds, then returns vid and purpose", () => {
    expect(readClaimed()).toBeNull();
    rememberClaimed("44444444-4444-4444-8444-444444444444", "LOOKUP");
    expect(readClaimed()).toEqual({ vid: "44444444-4444-4444-8444-444444444444", purpose: "LOOKUP" });
  });
  it("ignores malformed or tampered values", () => {
    window.sessionStorage.setItem("nazir.identity.claimed", JSON.stringify({ vid: "x", purpose: "ADMIN" }));
    expect(readClaimed()).toBeNull();
    window.sessionStorage.setItem("nazir.identity.claimed", "{not json");
    expect(readClaimed()).toBeNull();
  });
  it("fails safe when storage is unavailable", () => {
    vi.stubGlobal("window", {});
    expect(readClaimed()).toBeNull();
    expect(() => rememberClaimed("v", "BOOKING")).not.toThrow();
  });
});

describe("asLookupSession (A4-1 temporary verified state)", () => {
  const now = Date.parse("2026-11-28T10:00:00Z");
  it("accepts only an unexpired LOOKUP session", () => {
    const s = { purpose: "LOOKUP" as const, expiresAt: "2026-11-28T10:05:00Z", displayName: "홍*동" };
    expect(asLookupSession(s, now)).toBe(s);
  });
  it("does not accept a BOOKING session as LOOKUP verification", () => {
    expect(asLookupSession({ purpose: "BOOKING", expiresAt: "2026-11-28T10:20:00Z", displayName: null }, now)).toBeNull();
  });
  it("treats expired or missing sessions as not verified", () => {
    expect(asLookupSession({ purpose: "LOOKUP", expiresAt: "2026-11-28T09:59:59Z", displayName: null }, now)).toBeNull();
    expect(asLookupSession(null, now)).toBeNull();
  });
});
