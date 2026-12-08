import "server-only";
import {expiryJobScope,operationalCronSecret} from "../jobs/manual-job-config";
import { bookingTxDeps } from "./app-deps";
import type { ExpiryJobDeps } from "./expiry-job-route";

/** Application wiring of the expiry job: CRON_SECRET from the environment, the shared booking transaction deps. */
export const expiryJobAppDeps: ExpiryJobDeps = {
  cronSecret: () => operationalCronSecret(process.env),
  tx: bookingTxDeps,
  scope:()=>expiryJobScope(process.env),
};
