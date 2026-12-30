import { connection } from "next/server";
import { stagingAutoLoginAllowed } from "@/server/config/staging-auto-login";
import { adminRouteDeps } from "@/server/admin/app-deps";
import { csrf, failure, handleAdminMe, limitedText, response, token, unavailable } from "@/server/admin/auth-route";
import { previewEmailOtpConfig, sendPreviewEmailOtp } from "@/server/admin/preview-email-otp";
import { issuePreviewEmailOtp, loginAdmin } from "@/server/admin/session-store";
import { adminCookie } from "@/server/admin/credentials";
import { BINDING_COOKIE, isValidToken, readCookie } from "@/server/lib/cookies";

export async function POST(request: Request) {
  await connection();
  if (!stagingAutoLoginAllowed(process.env)) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  const config = previewEmailOtpConfig(process.env);
  if (!config?.stagingQa || config.account !== "director-preview@example.test") return unavailable();
  try {
    const deps = adminRouteDeps(request);
    if (deps.allowPasswordOnly !== "MFA_REQUIRED") return unavailable();
    csrf(request, deps);
    if ((request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase() !== "application/json" ||
        (await limitedText(request)).trim() !== "{}") return response({ error: { code: "VALIDATION_FAILED", message: "잘못된 테스트 요청입니다." } }, 400);
    const binding = readCookie(request.headers.get("cookie"), BINDING_COOKIE);
    if (!isValidToken(binding)) return unavailable();
    // Avoid issuing another challenge when the browser already has a valid session.
    const existing = await handleAdminMe(request, deps);
    if (existing.ok) return existing;
    if (existing.status !== 401) return existing;
    const code = process.env.NAZIR_STAGING_OTP ?? "";
    if (!/^\d{6}$/.test(code)) return unavailable();
    // Keep the existing per-account cooldown, rate limiting, OTP proof, audit and session handling.
    const issued = await issuePreviewEmailOtp(deps, config.account, binding, config,
      (recipient, value) => sendPreviewEmailOtp(config, recipient, value));
    if (!issued) return response({ error: { code: "RATE_LIMITED", message: "테스트 로그인 요청을 잠시 후 다시 시도해 주세요." } }, 429, undefined, { "Retry-After": "60" });
    const result = await loginAdmin(deps, config.account, null, token(request), undefined, { code, binding, config }, { userAgent: request.headers.get("user-agent") });
    if (!result) return unavailable();
    return response({ id: result.admin.id, name: result.admin.name, role: result.admin.role }, 200, adminCookie(result.token, result.maxAgeSeconds));
  } catch (error) {
    return failure(error);
  }
}
