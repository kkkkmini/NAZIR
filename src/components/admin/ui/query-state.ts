"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback } from "react";

/**
 * 목록 화면의 필터·페이지 상태를 URL 쿼리에 둔다(새로고침·공유·뒤로 가기 보존).
 * 값 검증은 각 화면이 서버 허용 목록 기준으로 한다(잘못된 값은 무시하고 기본값 사용).
 */
export function useQueryState() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const get = useCallback((key: string) => params.get(key) ?? "", [params]);
  const set = useCallback(
    (patch: Record<string, string | number | null | undefined>, resetOffset = true) => {
      const next = new URLSearchParams(params.toString());
      for (const [k, v] of Object.entries(patch)) {
        if (v === null || v === undefined || v === "") next.delete(k);
        else next.set(k, String(v));
      }
      if (resetOffset && !("offset" in patch)) next.delete("offset");
      const s = next.toString();
      router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
    },
    [params, pathname, router],
  );
  return { get, set, key: params.toString() };
}

export function parseOffset(raw: string): number {
  if (!/^\d{1,5}$/.test(raw)) return 0;
  const n = Number(raw);
  return n <= 10000 ? n : 0;
}

export function oneOf<T extends string>(raw: string, allowed: readonly T[]): T | null {
  return (allowed as readonly string[]).includes(raw) ? (raw as T) : null;
}
