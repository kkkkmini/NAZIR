import "server-only";
import {getRateLimit} from "../rate-limit/app-deps";
import {resolveClientIp} from "../rate-limit/client-ip";
import {AppError} from "../lib/errors";
import type {CatalogGuard} from "./http";
/** One shared bucket per trusted IP across all IDs; malformed IDs count too. Never log/store raw IP. */
export const catalogGuard=(request:Request,kind:"read"|"seats"):CatalogGuard=>async()=>{
  let rate:ReturnType<typeof getRateLimit>,ip:string;
  try{rate=getRateLimit();ip=resolveClientIp(request.headers,rate.config.ipSource);}
  catch{throw new AppError("RATE_LIMIT_UNAVAILABLE","일시적으로 요청을 처리할 수 없습니다. 잠시 후 다시 시도해 주세요.");}
  await rate.limiter.enforce(kind==="seats"?"catalog.seats.ip":"catalog.read.ip",[["ip",ip]]);
};
