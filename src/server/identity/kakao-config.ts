import type { KakaoAccountConfig } from "./providers/kakao-account";
type Env = Record<string, string | undefined>;

/** Production credentials are explicitly separate; never fall back to Preview secrets. */
export function loadKakaoAccountConfig(env: Env): KakaoAccountConfig {
  const production = env.VERCEL_ENV === "production" || env.NAZIR_RUNTIME_ENV === "production";
  return {
    appId: env.KAKAO_APP_ID ?? "",
    restApiKey: (production ? env.KAKAO_REST_API_KEY_PRODUCTION : env.KAKAO_REST_API_KEY) ?? "",
    clientSecret: (production ? env.KAKAO_CLIENT_SECRET_PRODUCTION : env.KAKAO_CLIENT_SECRET) ?? "",
    redirectUri: env.KAKAO_REDIRECT_URI ?? "",
  };
}
