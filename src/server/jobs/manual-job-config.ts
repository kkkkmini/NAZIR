import {isManualTransferPreviewBranch,manualTransferPreviewAllowed} from "../config/manual-transfer-preview";
import {manualTransferDevEnabled} from "../booking/manual-transfer-customer";
type Env=Record<string,string|undefined>;
export function isManualJobCandidate(env:Env){return isManualTransferPreviewBranch(env)||env.PAYMENT_PROVIDER==="manual_transfer"||env.NAZIR_MANUAL_TRANSFER_DEV_ENABLED==="true";}
/** A manual rehearsal never inherits the older environment's scheduler credential.
 * Even a misconfigured manual branch fails closed before any DB access. */
export function operationalCronSecret(env:Env):string|undefined{
 if(!isManualJobCandidate(env))return env.CRON_SECRET;
 if(!manualTransferDevEnabled(env))return undefined;
 const dedicated=env.NAZIR_TRANSFER_CRON_SECRET?.trim();
 return dedicated&&dedicated.length>=32&&dedicated!==env.CRON_SECRET?.trim()?dedicated:undefined;
}
export function expiryJobScope(env:Env):"all"|"manual"|"disabled"{
 if(!isManualJobCandidate(env))return "all";
 return manualTransferDevEnabled(env)&&env.NAZIR_TRANSFER_EXPIRY_JOB_ENABLED==="true"?"manual":"disabled";
}
export function manualJobMonitoringEnabled(env:Env){return manualTransferPreviewAllowed(env)&&env.NAZIR_TRANSFER_JOB_MONITOR_ENABLED==="true";}
