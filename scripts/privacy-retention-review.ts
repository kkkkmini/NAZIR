/** Read-only show inventory; usage: npm run privacy:retention-review -- <show UUID>.
 * Never executes erasure. Output has aggregate counts only. */
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { assertRuntimeDatabaseConfig } from "../src/server/config/database-config";
import { resolveRuntimeEnv } from "../src/server/config/runtime-config";
import { buildPgPoolConfig } from "../src/server/db/pg-adapter";
import { reviewShowRetention } from "../src/server/privacy/retention-review";

async function main() {
  const showId = process.argv[2];
  if (!showId || process.argv.length !== 3) throw new Error("SHOW_ID_REQUIRED");
  const { runtimeEnv } = resolveRuntimeEnv(process.env);
  if (!assertRuntimeDatabaseConfig(runtimeEnv, process.env)) throw new Error("DATABASE_URL_REQUIRED");
  const prisma = new PrismaClient({adapter: new PrismaPg(buildPgPoolConfig(process.env.DATABASE_URL))});
  try {
    const report = await prisma.$transaction(async tx => {
      await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      return reviewShowRetention(<T>(query: string, params: unknown[]) => tx.$queryRawUnsafe<T[]>(query, ...params), showId);
    });
    console.log(JSON.stringify({mode:"REVIEW_ONLY", ...report, legalHoldReviewRequired:true, externalCopiesReviewRequired:true}, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}
main().catch(() => { console.error("PRIVACY_RETENTION_REVIEW_FAILED"); process.exitCode = 1; });
