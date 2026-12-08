import "server-only";
import {manualTransferDevEnabled} from "./manual-transfer-customer";
import {isManualTransferPreviewBranch} from "../config/manual-transfer-preview";
import { bookingTxDeps } from "./app-deps";
import type { ExpiryJobDeps } from "./expiry-job-route";

/** Application wiring of the expiry job: CRON_SECRET from the environment, the shared booking transaction deps. */
export const expiryJobAppDeps: ExpiryJobDeps = {
  cronSecret: () => process.env.CRON_SECRET,
  tx: bookingTxDeps,
  scope:()=>{
    const env=process.env;
    if(isManualTransferPreviewBranch(env)||env.PAYMENT_PROVIDER==="manual_transfer"||env.NAZIR_MANUAL_TRANSFER_DEV_ENABLED==="true")return manualTransferDevEnabled(env)?"manual":"disabled";
    return "all";
  },
};
