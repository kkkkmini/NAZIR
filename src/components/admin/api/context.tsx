"use client";

import { createContext, useCallback, useContext, type ReactNode } from "react";
import { adminApi, type AdminApi } from "./endpoints";
import type { OpsApi } from "./ops";

/**
 * 화면이 쓰는 데이터 원천(어댑터).
 *
 * - live(기본값): 실제 관리자 API(`adminApi()` — 서버 인증·CSRF·권한 검증을 그대로 거친다).
 * - demo: /admin/demo 전용 합성 데이터 어댑터(브라우저 메모리). 네트워크를 쓰지 않으며 실제 서버·DB와 닿지 않는다.
 *
 * 화면 컴포넌트는 어느 쪽인지 몰라도 되도록 같은 `AdminApi` 모양을 쓴다. 실서버 인증 가드(AdminSessionProvider)에는
 * 우회 분기를 두지 않는다 — 데모는 별도 경로(/admin/demo)에서 별도 프로바이더로만 조립된다.
 */
export interface AdminEnv {
  mode: "live" | "demo";
  /** 화면 경로 접두사: live "/admin", demo "/admin/demo". */
  base: string;
  api: AdminApi;
  /**
   * 운영 목표 경험(집계·통합 검색·직접 환불·좌석 이동·작업 기록 이름 등, api/ops.ts).
   * 실서버 API가 없으므로 live에서는 null — 화면은 기능을 숨기거나 '서버 미지원'으로 안내하고 값을 만들지 않는다.
   */
  ops: OpsApi | null;
}

let liveApi: AdminApi | null = null;
function live(): AdminApi {
  if (!liveApi) liveApi = adminApi();
  return liveApi;
}

const LIVE_ENV: AdminEnv = {
  mode: "live",
  base: "/admin",
  get api() {
    return live();
  },
  ops: null,
};

const Ctx = createContext<AdminEnv>(LIVE_ENV);

export function AdminEnvProvider({ value, children }: { value: AdminEnv; children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAdminEnv(): AdminEnv {
  return useContext(Ctx);
}

export function useAdminApi(): AdminApi {
  return useContext(Ctx).api;
}

/** "/admin/…" 경로를 현재 환경의 접두사로 바꾼다(live는 그대로). /admin 밖 경로는 건드리지 않는다. */
export function mapAdminPath(base: string, href: string): string {
  if (base === "/admin") return href;
  if (href === "/admin") return base;
  if (href === base || href.startsWith(`${base}/`) || href.startsWith(`${base}?`)) return href;
  if (href.startsWith("/admin/") || href.startsWith("/admin?")) return `${base}${href.slice("/admin".length)}`;
  return href;
}

export function useAdminPath(): (href: string) => string {
  const { base } = useContext(Ctx);
  return useCallback((href: string) => mapAdminPath(base, href), [base]);
}

/** 현재 경로에서 접두사를 떼어 화면 기준 경로("/admin/…")로 — 메뉴 활성 표시용. */
export function toCanonicalPath(base: string, pathname: string): string {
  if (base === "/admin") return pathname;
  if (pathname === base) return "/admin";
  if (pathname.startsWith(`${base}/`)) return `/admin${pathname.slice(base.length)}`;
  return pathname;
}

export function useOps(): OpsApi | null {
  return useContext(Ctx).ops;
}
