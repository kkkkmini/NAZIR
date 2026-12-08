import 'server-only';
import { bookingTxDeps } from '../booking/app-deps';
import { runBookingTx } from '../booking/tx';
import { loadKeyring } from '../lib/secrets';
import { adminRouteDeps } from './app-deps';
import type { AdminReadDeps,ReadTarget } from './read-route';
import {manualTransferPreviewAllowed} from '../config/manual-transfer-preview';
import { rehearsalOperationsAllowed } from '../config/rehearsal-preview';
import { expireOrder } from '../booking/order-lifecycle';
import { runExpiryBatch } from '../booking/expiry-job';
import { getRateLimit } from '../rate-limit/app-deps';
async function expireDue(target:ReadTarget,manual=false){
  const deps=bookingTxDeps();
  if(target.kind==='orders'&&target.id!==undefined){
    const ids=await runBookingTx(deps,{name:'admin.read.expiry.detail',fn:tx=>tx<{id:string}>(`SELECT id FROM orders WHERE id=$1::uuid AND status='PENDING' AND deposit_reported_at IS NULL AND hold_expires_at<=now() AND (NOT $2::boolean OR payment_mode=\'MANUAL_TRANSFER\')`,[target.id,manual])});
    if(ids.length)await expireOrder(deps,target.id,'SYSTEM',manual);return;
  }
  if(target.kind==='seats'&&target.id!==undefined){
    const ids=await runBookingTx(deps,{name:'admin.read.expiry.scan',fn:tx=>tx<{id:string}>(`SELECT id FROM orders WHERE show_session_id=$1::uuid AND status='PENDING' AND deposit_reported_at IS NULL AND hold_expires_at<=now() AND (NOT $2::boolean OR payment_mode=\'MANUAL_TRANSFER\') ORDER BY hold_expires_at,id LIMIT 20`,[target.id,manual])});
    for(const row of ids)await expireOrder(deps,row.id,'SYSTEM',manual);return;
  }
  await runExpiryBatch(deps,20,manual);
}
export function adminReadDeps(request:Request):AdminReadDeps {
  return {...adminRouteDeps(request),tx:fn=>runBookingTx(bookingTxDeps(),{name:'admin.read',fn}),piiKeys:()=>loadKeyring(process.env,'NAZIR_PII_ENC'),...((rehearsalOperationsAllowed(process.env)||manualTransferPreviewAllowed(process.env))?{expireDue:(target:ReadTarget)=>expireDue(target,manualTransferPreviewAllowed(process.env)),limitContactSearch:async(adminId:string)=>{await getRateLimit().limiter.enforce('admin.contact_search.actor',[['adminId',adminId]]);}}:{})};
}
