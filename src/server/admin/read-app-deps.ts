import 'server-only';
import { bookingTxDeps } from '../booking/app-deps';
import { runBookingTx } from '../booking/tx';
import { loadKeyring } from '../lib/secrets';
import { adminRouteDeps } from './app-deps';
import type { AdminReadDeps } from './read-route';
export function adminReadDeps(request:Request):AdminReadDeps {
  return {...adminRouteDeps(request),tx:fn=>runBookingTx(bookingTxDeps(),{name:'admin.read',fn}),piiKeys:()=>loadKeyring(process.env,'NAZIR_PII_ENC')};
}
