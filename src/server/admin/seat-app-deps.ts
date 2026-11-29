import 'server-only';
import { bookingTxDeps } from '../booking/app-deps';
import { runBookingTx } from '../booking/tx';
import { expireOrder } from '../booking/order-lifecycle';
import { adminRouteDeps } from './app-deps';
import type { AdminSeatDeps } from './seat-route';
export function adminSeatDeps(request:Request):AdminSeatDeps {
  return {...adminRouteDeps(request),tx:fn=>runBookingTx(bookingTxDeps(),{name:'admin.seat',fn}),expire:id=>expireOrder(bookingTxDeps(),id,'SYSTEM')};
}
