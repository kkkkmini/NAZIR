import {protectedPhase1QaAllowed} from "../config/phase1-protected-qa";
import {isManualTransferPreviewBranch,manualTransferPreviewAllowed} from "../config/manual-transfer-preview";
import {manualTransferDevEnabled} from "../booking/manual-transfer-customer";
type Env=Record<string,string|undefined>;
export function isManualJobCandidate(env:Env){return isManualTransferPreviewBranch(env)||env.PAYMENT_PROVIDER==="manual_transfer"||env.NAZIR_MANUAL_TRANSFER_DEV_ENABLED==="true";}
/** A manual rehearsal never inherits the older environment's scheduler credential.
 * Even a misconfigured manual branch fails closed before any DB access. */
export function operationalCronSecret(env:Env):string|undefined{
 if(protectedPhase1QaAllowed(env))return env.NAZIR_TRANSFER_EXPIRY_JOB_ENABLED==="true"&&(env.CRON_SECRET?.trim().length??0)>=32?env.CRON_SECRET:undefined;
 if(!isManualJobCandidate(env))return env.CRON_SECRET;
 if(!manualTransferDevEnabled(env))return undefined;
 const dedicated=env.NAZIR_TRANSFER_CRON_SECRET?.trim();
 if(!dedicated||dedicated.length<32)return undefined;
 // Vercel's legacy-compatible scheduled HTTP dispatch sends CRON_SECRET. Only this
 // explicit isolated branch can opt in to the same newly provisioned branch credential.
 if(env.NAZIR_TRANSFER_SCHEDULE_PATH_ENABLED==="true")return dedicated===env.CRON_SECRET?.trim()?dedicated:undefined;
 return dedicated!==env.CRON_SECRET?.trim()?dedicated:undefined;
}
export function expiryJobScope(env:Env):"all"|"manual"|"disabled"{
 if(!isManualJobCandidate(env))return "all";
 return manualTransferDevEnabled(env)&&env.NAZIR_TRANSFER_EXPIRY_JOB_ENABLED==="true"?"manual":"disabled";
}
export function manualJobMonitoringEnabled(env:Env){return (manualTransferPreviewAllowed(env)||protectedPhase1QaAllowed(env))&&env.NAZIR_TRANSFER_JOB_MONITOR_ENABLED==="true";}
