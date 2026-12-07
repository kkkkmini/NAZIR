import "server-only";
import {manualTransferDevEnabled} from "../booking/manual-transfer-customer";
import { connection } from "next/server";
import { getRuntimeConfig } from "@/server/config/server-config";
import type { RuntimeConfig } from "@/server/config/runtime-config";
import { getSecurityConfig } from "./app-deps";

/**
 * A3-2·A4-1·A7에서 본인인증을 어떤 방식으로 진행할지 판단한다(요청 시점).
 * - "live": 서버 API(bootstrap → POST /identity-verifications → callback → claim)로 실제 흐름을 진행한다.
 *   지금 쓸 수 있는 Provider는 Mock(local/test 전용)뿐이다. NICE adapter는 아직 fail-closed placeholder(A-049)라
 *   staging·production은 "live"가 되지 않는다. NICE가 구현되면 이 판단에 NICE 준비 상태를 더한다.
 * - "dev-preview": local/test 전용 화면 상태 미리보기(기존 동작). 인증·세션 발급을 하지 않는다.
 * - "not-ready": 시작 불가(설정 부족·Provider 미준비). fail-closed.
 *
 * local/test에서 실제 흐름(Mock)은 NAZIR_IDENTITY_FLOW=live로 옵트인한다(기본은 기존 미리보기 유지).
 */
export type IdentityStartMode = "dev-preview" | "live" | "not-ready";

type ModeConfig = Pick<RuntimeConfig, "runtimeEnv" | "identity">;

/** 순수 판단 함수(테스트용). config가 null이면 설정 오류 → not-ready. */
export function resolveIdentityStartMode(config: ModeConfig | null, securityReady: boolean, env: Record<string, string | undefined>): IdentityStartMode {
  if (!config) return "not-ready";
  if(manualTransferDevEnabled(env))return securityReady?"live":"not-ready";
  const dev = config.runtimeEnv === "local" || config.runtimeEnv === "test";
  if (!dev) return "not-ready"; // NICE 미구현, Mock 금지(D-013·A-024)
  if (env.NAZIR_IDENTITY_FLOW?.trim() === "live" && config.identity.kind === "mock" && securityReady) return "live";
  return "dev-preview";
}

export async function getIdentityStartMode(): Promise<IdentityStartMode> {
  await connection();
  let config: ModeConfig | null = null;
  try {
    config = getRuntimeConfig();
  } catch {
    return "not-ready";
  }
  let securityReady = false;
  try {
    getSecurityConfig();
    securityReady = true;
  } catch {}
  return resolveIdentityStartMode(config, securityReady, process.env);
}
