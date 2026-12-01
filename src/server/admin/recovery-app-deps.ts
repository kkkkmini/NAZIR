import 'server-only';
import { bookingTxDeps } from '../booking/app-deps';
import { runBookingTx } from '../booking/tx';
import { adminRouteDeps } from './app-deps';
import type {AdminRecoveryRouteDeps} from './recovery-route';
import {recoveryDeps} from '../payments/payment-app-deps';
import {operationalEnvironment} from '../outbox/operational-config';
export function adminRecoveryDeps(request:Request):AdminRecoveryRouteDeps{
  return {...adminRouteDeps(request),tx:fn=>runBookingTx(bookingTxDeps(),{name:'admin.recovery',fn}),reviewRecovery:()=>{
    if(operationalEnvironment(process.env)==='production'||process.env.NAZIR_ADMIN_REQUERY_ENABLED!=='true')return null;
    return recoveryDeps();
  }};
}
