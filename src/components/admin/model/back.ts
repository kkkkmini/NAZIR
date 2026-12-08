/**
 * 예매 상세의 돌아가기 경로(R32). `from` 쿼리로 진입한 콘솔 내부 화면을 받되,
 * 외부 주소·프로토콜 상대 주소(//)·다른 경로는 받지 않고 예매 목록으로 돌아간다.
 */
const ALLOWED: { re: RegExp; label: string }[] = [
  { re: /^\/admin\/deposits(\?[^#]*)?$/, label: "입금·환불 업무" },
  { re: /^\/admin\/orders(\?[^#]*)?$/, label: "예매 목록" },
  { re: /^\/admin(\?[^#]*)?$/, label: "대시보드" },
  { re: /^\/admin\/seats(\?[^#]*)?$/, label: "좌석 관리" },
  { re: /^\/admin\/review-cases(\?[^#]*)?$/, label: "확인 필요 사안" },
  { re: /^\/admin\/audit(\?[^#]*)?$/, label: "작업 기록" },
];
export const BACK_DEFAULT = { href: "/admin/orders", label: "예매 목록" } as const;

export function safeBack(from: string | null | undefined): { href: string; label: string } {
  if (!from || from.length > 600 || from.includes("//") || from.includes("\\") || /[\u0000-\u001f]/.test(from)) return BACK_DEFAULT;
  const hit = ALLOWED.find((a) => a.re.test(from));
  return hit ? { href: from, label: hit.label } : BACK_DEFAULT;
}

/** 상세로 갈 때 붙일 from 값(현재 화면 경로 + 쿼리) */
export function withFrom(detailHref: string, from: string): string {
  return `${detailHref}${detailHref.includes("?") ? "&" : "?"}from=${encodeURIComponent(from)}`;
}

/** 목록 스크롤 복원 키 — 검색어(개인정보 가능)를 저장하지 않도록 쿼리의 해시만 쓴다. */
export function listKey(search: string): string {
  let h = 5381;
  for (let i = 0; i < search.length; i++) h = ((h << 5) + h + search.charCodeAt(i)) | 0;
  return `adm-orders-scroll:${(h >>> 0).toString(36)}`;
}
