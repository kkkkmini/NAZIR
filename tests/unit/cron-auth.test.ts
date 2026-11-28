/** JOB-U01: scheduled-job authentication is fail-closed and exact. */
import { describe, expect, it } from "vitest";
import { MIN_CRON_SECRET_LENGTH, assertStartupCronConfig, checkCronAuthorization } from "@/server/jobs/cron-auth";
import { SecretConfigError } from "@/server/lib/secrets";

const SECRET = "s".repeat(MIN_CRON_SECRET_LENGTH);
const h = (auth?: string) => new Headers(auth === undefined ? {} : { authorization: auth });

describe("JOB-U01 checkCronAuthorization", () => {
  it("accepts exactly `Bearer <secret>`", () => {
    expect(checkCronAuthorization(h(`Bearer ${SECRET}`), SECRET)).toEqual({ ok: true });
    expect(checkCronAuthorization(h(`Bearer ${SECRET}`), `  ${SECRET}\n`)).toEqual({ ok: true }); // env value whitespace
  });
  it.each([[undefined], [""], ["Bearer"], [`bearer ${SECRET}`], [`Bearer ${SECRET}x`], [`Bearer ${SECRET.slice(1)}`], [SECRET], [`Basic ${SECRET}`]])(
    "refuses %j with 401",
    (auth) => expect(checkCronAuthorization(h(auth), SECRET)).toEqual({ ok: false, status: 401, code: "JOB_UNAUTHORIZED" }),
  );
  it.each([[undefined], [""], ["   "], ["s".repeat(MIN_CRON_SECRET_LENGTH - 1)]])("no usable secret (%j) → 503, never runs, even with a matching header", (secret) => {
    expect(checkCronAuthorization(h(`Bearer ${secret ?? ""}`), secret)).toEqual({ ok: false, status: 503, code: "JOB_UNAVAILABLE" });
    expect(checkCronAuthorization(h("Bearer "), secret)).toEqual({ ok: false, status: 503, code: "JOB_UNAVAILABLE" });
  });
});

describe("JOB-U02 assertStartupCronConfig (Q-038, A-057)", () => {
  const LONG = "x".repeat(MIN_CRON_SECRET_LENGTH);
  it("staging/production refuse a missing, blank or short CRON_SECRET with SecretConfigError", () => {
    for (const env of ["staging", "production"]) {
      for (const v of [undefined, "", "   ", "x".repeat(MIN_CRON_SECRET_LENGTH - 1), `  ${"x".repeat(MIN_CRON_SECRET_LENGTH - 1)}  `]) {
        expect(() => assertStartupCronConfig({ CRON_SECRET: v }, env)).toThrow(SecretConfigError);
      }
    }
  });
  it("staging/production accept a secret of at least the minimum length (trimmed, like the endpoint)", () => {
    for (const env of ["staging", "production"]) {
      expect(() => assertStartupCronConfig({ CRON_SECRET: LONG }, env)).not.toThrow();
      expect(() => assertStartupCronConfig({ CRON_SECRET: `\n${LONG} ` }, env)).not.toThrow();
    }
  });
  it("local/test keep their behaviour: no startup requirement", () => {
    for (const env of ["local", "test"]) {
      expect(() => assertStartupCronConfig({}, env)).not.toThrow();
      expect(() => assertStartupCronConfig({ CRON_SECRET: "short" }, env)).not.toThrow();
    }
  });
  it("never puts the secret value in the error message", () => {
    const short = "leak-marker-" + "y".repeat(5);
    try {
      assertStartupCronConfig({ CRON_SECRET: short }, "production");
      throw new Error("expected a rejection");
    } catch (e) {
      expect(e).toBeInstanceOf(SecretConfigError);
      expect((e as Error).message).not.toContain(short);
      expect((e as Error).message).toContain("CRON_SECRET");
    }
  });
});
