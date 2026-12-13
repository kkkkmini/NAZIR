/** 관리자 화면 표시 형식 — 순수 함수(테스트 대상). 시각은 항상 한국 시간(Asia/Seoul)으로 표시한다. */

const KST = "Asia/Seoul";

/** 서버 금액(정수 문자열 또는 number)을 "12,345원"으로. 정수가 아니면 원문 그대로 둔다(추정 금지). */
export function formatWon(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const s = String(value);
  if (!/^-?\d+$/.test(s)) return s;
  const neg = s.startsWith("-");
  const digits = neg ? s.slice(1) : s;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${neg ? "-" : ""}${grouped}원`;
}

/** 정확한 정수 금액 합산(BigInt). 하나라도 정수 문자열이 아니면 null. */
export function sumAmounts(values: readonly (string | null | undefined)[]): string | null {
  let total = BigInt(0);
  for (const v of values) {
    if (v === null || v === undefined || !/^-?\d+$/.test(v)) return null;
    total += BigInt(v);
  }
  return total.toString();
}

const dateTimeFmt = new Intl.DateTimeFormat("ko-KR", {
  timeZone: KST,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const dateTimeSecFmt = new Intl.DateTimeFormat("ko-KR", {
  timeZone: KST,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

function parts(fmt: Intl.DateTimeFormat, d: Date): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of fmt.formatToParts(d)) out[p.type] = p.value;
  return out;
}

/** "2026-12-25 19:30" (KST) */
export function formatDateTime(iso: string | null | undefined, withSeconds = false): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const p = parts(withSeconds ? dateTimeSecFmt : dateTimeFmt, d);
  const hour = p.hour === "24" ? "00" : p.hour;
  return `${p.year}-${p.month}-${p.day} ${hour}:${p.minute}${withSeconds ? `:${p.second}` : ""}`;
}

const weekday = new Intl.DateTimeFormat("ko-KR", { timeZone: KST, weekday: "short" });
/** "12월 25일 (목) 19:30" — 회차 표시용 */
export function formatSessionTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const p = parts(dateTimeFmt, d);
  const hour = p.hour === "24" ? "00" : p.hour;
  return `${Number(p.month)}월 ${Number(p.day)}일 (${weekday.format(d)}) ${hour}:${p.minute}`;
}

/**
 * `<input type="datetime-local">` 값(KST 벽시계 시각, "YYYY-MM-DDTHH:mm")을 서버가 요구하는 정규 UTC ISO 문자열로.
 * 서버(parseSeatRefundIntake)는 `new Date(x).toISOString() === x`만 허용한다.
 */
export function kstLocalToIso(local: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) return null;
  const [, y, mo, d, h, mi] = m.map(Number);
  const utc = Date.UTC(y, mo - 1, d, h - 9, mi);
  const date = new Date(utc);
  if (Number.isNaN(date.getTime())) return null;
  // 존재하지 않는 날짜(2월 30일 등) 거부
  const back = new Date(utc + 9 * 3600_000);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return date.toISOString();
}

/** 현재 시각을 datetime-local 기본값(KST)으로. */
export function nowKstLocal(now: Date = new Date()): string {
  const k = new Date(now.getTime() + 9 * 3600_000);
  return k.toISOString().slice(0, 16);
}

/** UUID 앞 8자리 — 표에서 식별자를 짧게 보여줄 때(전체 값은 title로 제공). */
export function shortId(id: string | null | undefined): string {
  if (!id) return "—";
  return id.length > 8 ? id.slice(0, 8) : id;
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ORDER_NUMBER_RE = /^[A-Za-z0-9_-]{1,40}$/;

/**
 * 서버 refundReason()과 같은 규칙(사유·메모 공통): 공백 제외 1자 이상, 300자 이하, 제어문자 없음.
 * 오류 문구를 돌려주고, 통과하면 null.
 */
export function reasonError(value: string): string | null {
  if (!value.trim()) return "사유를 입력해 주세요.";
  if (value.length > 300) return "300자 이내로 입력해 주세요.";
  if ([...value].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) return "줄바꿈·제어문자는 사용할 수 없습니다.";
  return null;
}

/** 로그인 후 돌아갈 경로: 같은 사이트의 /admin 하위 경로만 허용(오픈 리다이렉트 방지). */
export function safeNextPath(raw: string | null | undefined): string {
  if (!raw) return "/admin";
  if (!raw.startsWith("/admin") || raw.startsWith("//") || raw.includes("\\") || /[\u0000-\u001f]/.test(raw)) return "/admin";
  if (raw.startsWith("/admin/login")) return "/admin";
  const next = raw.slice("/admin".length);
  if (next !== "" && !next.startsWith("/") && !next.startsWith("?")) return "/admin";
  return raw;
}

/**
 * 작업 대기열 건수. 전용 집계 API가 없으므로 상태 필터 목록을 최대 100건 조회해 정확한 건수만 표시하고,
 * 100건을 넘으면 "100건 이상"으로 표시한다(일부 페이지로 전체 통계를 추정하지 않는다).
 */
export function boundedCount(page: { items: readonly unknown[]; hasMore: boolean }): string {
  return page.hasMore ? `${page.items.length}건 이상` : `${page.items.length}건`;
}


/** "2/12(금) 16:00" — 표·탭용 짧은 회차 표시(KST). */
export function formatSessionShort(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const p = parts(dateTimeFmt, d);
  const hour = p.hour === "24" ? "00" : p.hour;
  return `${Number(p.month)}/${Number(p.day)}(${weekday.format(d)}) ${hour}:${p.minute}`;
}

/** 정수 비율(%) — 분모 0이면 null. 표시만 반올림한다. */
export function percent(part: number, whole: number): number | null {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return null;
  return Math.round((part / whole) * 1000) / 10;
}

/** 큰 금액 요약: 41,040,000 → "4,104만원". 1만원 미만은 그대로. */
export function formatWonCompact(value: string | null | undefined): string {
  if (!value || !/^\d+$/.test(value)) return formatWon(value);
  const n = BigInt(value);
  if (n < BigInt(10000)) return formatWon(value);
  const man = n / BigInt(10000);
  const rest = n % BigInt(10000);
  return `${man.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")}만${rest === BigInt(0) ? "" : ` ${rest.toString()}`}원`;
}

/** Elapsed display only; exact timestamps remain in history. */
export function formatElapsed(iso:string|null|undefined,nowMs:number):string{
 if(!iso||!Number.isFinite(nowMs))return "—";
 const at=Date.parse(iso);if(!Number.isFinite(at))return "—";
 const minutes=Math.max(0,Math.floor((nowMs-at)/60000));
 if(minutes===0)return "방금 전";
 if(minutes<60)return minutes+"분 전";
 if(minutes<1440)return Math.floor(minutes/60)+"시간 전";
 return Math.floor(minutes/1440)+"일 전";
}
