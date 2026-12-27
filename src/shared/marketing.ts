/** Phase 1: first-party measurement only; no third-party tags. */
export const MARKETING_VERSION = "2026-12-27-v1";
export const MARKETING_RETENTION_END = "2027-03-17T00:00:00+09:00";
export function marketingCookieSeconds() { return Math.max(0,Math.floor((Date.parse(MARKETING_RETENTION_END)-Date.now())/1000)); }
export const MARKETING_PREFERENCE = "nz-marketing-choice-v1";
export const MARKETING_NOTICE = "선택 동의 시 임의 방문 식별값, 홍보 링크의 채널·캠페인 코드, 유입 사이트 분류, 방문 시각, 예매 연결 정보를 공연 홍보 효과 분석에 사용합니다. 이름·전화번호·카카오 계정 정보나 전체 방문 URL은 분석 데이터에 넣지 않습니다. 마지막 공연 종료 후 30일 이내 삭제하며, 동의하지 않아도 예매할 수 있습니다.";
export const MARKETING_TRANSFER_NOTICE = "선택 동의 시 방문 및 예매 시 위 분석 항목은 암호화된 인터넷 전송으로 Vercel Inc. (privacy@vercel.com) 및 Neon Inc. (privacy@neon.tech)의 싱가포르 리전에서 웹 처리·DB 저장에 이용됩니다. 서비스 제공자의 해외 지원·처리 위치는 별도 확인 대상입니다. 분석 처리 목적 및 보유기간은 위와 동일하며, 거부하거나 개인정보처리방침에서 철회할 수 있습니다.";
export type Touch = { source: string; medium: string; campaign: string | null; content: string | null; referrer: string | null };
/** Only campaign codes, not names, account IDs, email addresses or free text. No utm_term. */
function code(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const s = value.trim().toLowerCase();
  return /^[a-z][a-z0-9_-]{0,47}$/.test(s) && !/\d{6,}/.test(s) ? s : null;
}
export function classifyTouch(input: unknown): Touch | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const d = input as Record<string, unknown>;
  const referrer = code(d.referrer);
  const ref = referrer && ["google","naver","daum","bing","youtube","instagram","facebook","kakao","other","internal"].includes(referrer) ? referrer : null;
  const source = code(d.source), medium = code(d.medium), campaign = code(d.campaign), content = code(d.content);
  if (source || medium || campaign || content) return {source: source ?? "unknown", medium: medium ?? "unknown", campaign, content, referrer: ref === "internal" ? null : ref};
  if (ref === "internal") return null;
  if (ref && ["google","naver","daum","bing"].includes(ref)) return {source:ref,medium:"organic",campaign:null,content:null,referrer:ref};
  if (ref) return {source:ref,medium:"referral",campaign:null,content:null,referrer:ref};
  return {source:"direct",medium:"none",campaign:null,content:null,referrer:null};
}
/** Never send full URLs, paths or raw third-party domains. Unknown hosts collapse to other. */
export function classifyReferrer(value: string, ownOrigin: string): string | null {
  if (!value) return null;
  try {
    const u = new URL(value); if (!["https:","http:"].includes(u.protocol)) return "other";
    if (u.origin === ownOrigin || ["nazirticket.com","www.nazirticket.com","admin.nazirticket.com"].includes(u.hostname)) return "internal";
    const h=u.hostname;
    const matches=(domain:string)=>h===domain||h.endsWith("."+domain);
    if (matches("google.com")||matches("google.co.kr")) return "google";
    if (matches("naver.com")) return "naver";
    if (matches("daum.net")) return "daum";
    if (matches("bing.com")) return "bing";
    if (matches("youtube.com")||matches("youtu.be")) return "youtube";
    if (matches("instagram.com")) return "instagram";
    if (matches("facebook.com")||matches("fb.com")) return "facebook";
    if (matches("kakao.com")||matches("kakaocorp.com")) return "kakao";
    return "other";
  } catch { return "other"; }
}
export const UNKNOWN_TOUCH: Touch = {source:"unknown",medium:"unknown",campaign:null,content:null,referrer:null};

/** GA4-compatible taxonomy, pure adapter; intentionally no network or Google identifier. */
export function ga4CampaignFields(touch:Touch) {
  return {source:touch.source,medium:touch.medium,...(touch.campaign?{campaign:touch.campaign}:{}),...(touch.content?{content:touch.content}:{})};
}
