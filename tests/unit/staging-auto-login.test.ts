import { expect, it } from "vitest";
import { stagingAutoLoginAllowed } from "../../src/server/config/staging-auto-login";
const env = {
  VERCEL: "1", VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "staging/phase1",
  NAZIR_STAGING_QA_ENABLED: "true", NAZIR_RUNTIME_ENV: "test", NAZIR_MANUAL_TRANSFER_DEV_ENABLED: "true",
  PAYMENT_PROVIDER: "manual_transfer", IDENTITY_PROVIDER: "kakao",
  DATABASE_URL: "postgresql://nazir_staging_owner:fake@ep-frosty-band-br35ujw0.c-6.ap-southeast-1.aws.neon.tech/nazir_staging_test",
};
it("permits only the isolated staging preview", () => {
  expect(stagingAutoLoginAllowed(env)).toBe(true);
  for (const change of [
    { VERCEL: undefined }, { VERCEL_ENV: "production" }, { VERCEL_GIT_COMMIT_REF: "release/phase1" },
    { NAZIR_STAGING_QA_ENABLED: "false" }, { NAZIR_RUNTIME_ENV: "production" }, { PAYMENT_PROVIDER: "toss" },
    { IDENTITY_PROVIDER: "mock" }, { DATABASE_URL: env.DATABASE_URL.replace("nazir_staging_test", "nazir") },
    { DATABASE_URL: env.DATABASE_URL.replace("ep-frosty-band-br35ujw0", "ep-other") },
    { DATABASE_URL: env.DATABASE_URL.replace("nazir_staging_owner", "other") },
    { DATABASE_URL_UNPOOLED: env.DATABASE_URL },
  ]) expect(stagingAutoLoginAllowed({ ...env, ...change })).toBe(false);
});
