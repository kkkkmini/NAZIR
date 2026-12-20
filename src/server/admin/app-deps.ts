import {protectedPhase1QaAllowed} from "../config/phase1-protected-qa";
import 'server-only';
import { operationalEnvironment } from '../outbox/operational-config';
import {resolveAdminAccess} from './auth-access';
import { getAdminSecurityConfig } from '../identity/app-deps';
import { prismaTx } from '../identity/start-app-deps';
import { ADMIN_ACTOR_DIMENSION } from "../rate-limit/service";
import { getRateLimit } from '../rate-limit/app-deps';
import { resolveClientIp } from '../rate-limit/client-ip';
import { AppError } from '../lib/errors';
import type { AdminRouteDeps } from './auth-route';
import { parseEmailOtpKey } from './email-otp-key';
import type { AccountControlLimit } from './account-control';

export function adminRouteDeps(request: Request): AdminRouteDeps & AccountControlLimit {
  const raw=(operationalEnvironment(process.env)!=='production'||protectedPhase1QaAllowed(process.env))?(process.env.NAZIR_ADMIN_EMAIL_OTP_KEY??process.env.NAZIR_ADMIN_MFA_KEY):undefined;
  let mfaKey:Buffer|undefined;
  if(raw){try{mfaKey=parseEmailOtpKey(raw);}catch{/* Email OTP fails closed on missing/invalid key. */}}
  return {
    mfaKey,
    security:getAdminSecurityConfig,
    tx:prismaTx,
    // Default-off deployed runtime; strict email authentication is explicitly configured.
    allowPasswordOnly: resolveAdminAccess(process.env,mfaKey!==undefined),
    limitAccountControl: async adminId => {
      let rate: ReturnType<typeof getRateLimit>;
      let ip: string;
      try {
        rate = getRateLimit();
        ip = resolveClientIp(request.headers, rate.config.ipSource);
      } catch {
        throw new AppError('RATE_LIMIT_UNAVAILABLE','일시적으로 요청을 처리할 수 없습니다. 잠시 후 다시 시도해 주세요.');
      }
      await rate.limiter.enforce('admin.control.ip', [['ip', ip]]);
      await rate.limiter.enforce('admin.control.actor', [[ADMIN_ACTOR_DIMENSION, adminId]]);
    },
    limitMfa: async email=>{
      let rate: ReturnType<typeof getRateLimit>; let ip:string;
      try {rate=getRateLimit();ip=resolveClientIp(request.headers,rate.config.ipSource);}
      catch {throw new AppError('RATE_LIMIT_UNAVAILABLE','일시적으로 요청을 처리할 수 없습니다. 잠시 후 다시 시도해 주세요.');}
      await rate.limiter.enforce('admin.mfa.ip',[['ip',ip]]);
      await rate.limiter.enforce('admin.mfa.email',[['email',email.toLowerCase()]]);
    },
    limitLogin: async email=>{
      let rate: ReturnType<typeof getRateLimit>; let ip: string;
      try { rate=getRateLimit(); ip=resolveClientIp(request.headers,rate.config.ipSource); }
      catch { throw new AppError('RATE_LIMIT_UNAVAILABLE','일시적으로 요청을 처리할 수 없습니다. 잠시 후 다시 시도해 주세요.'); }
      // The network bucket bounds arbitrary email counter creation; email bucket protects a single account across IPs.
      await rate.limiter.enforce('admin.login.ip',[['ip',ip]]);
      await rate.limiter.enforce('admin.login.email',[['email',email.toLowerCase()]]);
    },
  };
}
