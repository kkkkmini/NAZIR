/**
 * /admin/demo 활성화 조건(서버에서 판단, 순수 함수). 기본은 꺼짐(실패 시 닫힘).
 *
 * - VERCEL_ENV=production → 항상 꺼짐(운영 배포).
 * - NAZIR_ADMIN_DEMO=off → 꺼짐(명시적 차단).
 * - VERCEL_ENV=preview → 켜짐. 접근 보호는 Vercel 배포 보호(Vercel Authentication — 팀 계정 로그인)가 맡는다.
 * - Vercel 밖: NAZIR_RUNTIME_ENV가 local 또는 test로 명시된 경우만 켜짐. 값이 없거나 staging·production·알 수 없으면 꺼짐.
 *
 * 데모는 실제 관리자 API·DB를 쓰지 않는다. 이 게이트는 '합성 화면을 어디서 보여 줄지'만 정하며,
 * 실서버 관리자 인증(ADMIN_AUTH_UNAVAILABLE 조건)과는 무관하고 그 조건을 바꾸지 않는다.
 */
export type DemoGateEnv = Partial<Record<"VERCEL_ENV" | "NAZIR_ADMIN_DEMO" | "NAZIR_RUNTIME_ENV", string | undefined>>;

export function adminDemoEnabled(env: DemoGateEnv): boolean {
  const vercel = env.VERCEL_ENV?.trim();
  if (vercel === "production") return false;
  if (env.NAZIR_ADMIN_DEMO?.trim().toLowerCase() === "off") return false;
  if (vercel === "preview") return true;
  if (vercel) return false;
  const runtime = env.NAZIR_RUNTIME_ENV?.trim();
  return runtime === "local" || runtime === "test";
}
