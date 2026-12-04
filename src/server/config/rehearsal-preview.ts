import type { DatabaseInfo } from "./database-config";
import { canonicalDatabaseHost, parseDatabaseUrl } from "./database-config";

type Env = Record<string, string | undefined>;

export const REHEARSAL_BRANCH = "track-f/protected-rehearsal-candidate";

export function isRehearsalPreview(env: Env): boolean {
  return env.VERCEL_ENV === "preview" && env.VERCEL_GIT_COMMIT_REF === REHEARSAL_BRANCH;
}

export function isRehearsalRuntimeDatabase(db: DatabaseInfo): boolean {
  return canonicalDatabaseHost(db.host) === "ep-ancient-queen-bizybgt6.c-5.ap-southeast-1.aws.neon.tech" &&
    db.port === "5432" &&
    db.database === "nazir_ops_preview_test" &&
    db.user === "nazir_ops_runtime";
}

export function rehearsalOperationsAllowed(env: Env): boolean {
  if (!isRehearsalPreview(env) || env.NAZIR_RUNTIME_ENV !== "test" ||
      env.NAZIR_PROTECTED_REHEARSAL_ENABLED !== "true") return false;
  try {
    return isRehearsalRuntimeDatabase(parseDatabaseUrl(env.DATABASE_URL));
  } catch {
    return false;
  }
}
