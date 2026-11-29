import 'server-only';
import { bookingTxDeps } from '../booking/app-deps';
import { runBookingTx } from '../booking/tx';
import { adminRouteDeps } from './app-deps';
import type { AdminRouteDeps } from './auth-route';
export function adminRecoveryDeps(request:Request):AdminRouteDeps{
  return {...adminRouteDeps(request),tx:fn=>runBookingTx(bookingTxDeps(),{name:'admin.recovery',fn})};
}
