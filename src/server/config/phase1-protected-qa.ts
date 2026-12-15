import { canonicalDatabaseHost, parseDatabaseUrl } from "./database-config";

type Env = Record<string, string | undefined>;
export const PHASE1_BRANCH = "release/phase1";
export const PHASE1_DATABASE_HOST = "ep-summer-violet-bi1oir4c.c-5.ap-southeast-1.aws.neon.tech";

/** Protected rehearsal only. Vercel access protection must independently be enabled
 * for ALL domains. This is not a public sales authorization or live bank integration.
 * Never accept an inherited Preview database, owner credentials, or legacy providers. */
export function protectedPhase1QaAllowed(env: Env): boolean {
  if (env.VERCEL_ENV !== "production" || env.VERCEL_GIT_COMMIT_REF !== PHASE1_BRANCH ||
      env.NAZIR_RUNTIME_ENV !== "production" || env.NAZIR_PROTECTED_PHASE1_QA !== "true" ||
      env.PAYMENT_PROVIDER !== "manual_transfer" || env.IDENTITY_PROVIDER !== "kakao" ||
      env.NAZIR_APP_ORIGIN !== "https://nazirticket.com" ||
      env.NAZIR_ADMIN_APP_ORIGIN !== "https://admin.nazirticket.com" ||
      env.DATABASE_URL_UNPOOLED?.trim() || env.NAZIR_MANUAL_TRANSFER_DEV_ENABLED === "true")
    return false;
  try {
    const db = parseDatabaseUrl(env.DATABASE_URL);
    return canonicalDatabaseHost(db.host) === PHASE1_DATABASE_HOST && db.port === "5432" &&
      db.database === "nazir_production" && db.user === "nazir_runtime";
  } catch { return false; }
}
