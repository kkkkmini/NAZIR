import { stagingQaAllowed } from "./manual-transfer-preview";

// The project must keep Vercel Authentication enabled for all Preview deployments.
// No public/production host or other database can opt into this path.
export function stagingAutoLoginAllowed(env: Record<string, string | undefined>): boolean {
  return env.VERCEL === "1" && stagingQaAllowed(env);
}
