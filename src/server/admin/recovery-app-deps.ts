import 'server-only';
import {getRuntimeConfig} from '../config/server-config';
import {TossPaymentProvider} from '../payments/providers/toss';
import type {RefundLookupPort} from './refund-lookup';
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

export function adminRefundProvider(): RefundLookupPort | null {
  if (operationalEnvironment(process.env) === 'production' || process.env.NAZIR_ADMIN_REFUND_LOOKUP_ENABLED !== 'true') return null;
  const {runtimeEnv, payment} = getRuntimeConfig();
  const toss = payment.toss;
  if (runtimeEnv !== 'test' || payment.kind !== 'toss' || !toss ||
      toss.keyMode !== 'test' || toss.expectedMerchantIds.length === 0) return null;
  const provider = new TossPaymentProvider({secretKey:toss.secretKey});
  return {provider:provider.name,lookup:input=>provider.lookupCancellation(input,toss.expectedMerchantIds)};
}
