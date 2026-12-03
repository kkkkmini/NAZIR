"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { AdminApiError, adminClient, setSessionListener, type AdminMe } from "../api/client";
import { adminApi } from "../api/endpoints";
import { can, type Capability } from "../model/permissions";

type SessionState = { status: "checking" } | { status: "signed-in"; me: AdminMe } | { status: "unavailable" } | { status: "error"; error: unknown };

interface SessionValue {
  me: AdminMe;
  can: (c: Capability) => boolean;
  logout: () => Promise<void>;
}

const Ctx = createContext<SessionValue | null>(null);

export function useAdminSession(): SessionValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAdminSession outside AdminSessionProvider");
  return v;
}

export function loginHref(pathname: string, reason?: "expired" | "signed-out" | "mfa-enrolled"): string {
  const q = new URLSearchParams();
  if (pathname && pathname !== "/admin" && !pathname.startsWith("/admin/login")) q.set("next", pathname);
  if (reason) q.set("reason", reason);
  const s = q.toString();
  return `/admin/login${s ? `?${s}` : ""}`;
}

/**
 * 인증 가드(표시용): 서버 /admin/me로 세션을 확인하고, 없으면 로그인으로 보낸다.
 * 실제 접근 통제는 모든 관리자 API가 매 요청 서버에서 수행한다 — 이 가드는 화면 노출만 막는다.
 */
export function AdminSessionProvider({ children, fallback }: { children: ReactNode; fallback: (state: "checking" | "unavailable" | { error: unknown; retry: () => void }) => ReactNode }) {
  const router = useRouter();
  const [state, setState] = useState<SessionState>({ status: "checking" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    adminClient()
      .me()
      .then(
        (me) => alive && setState({ status: "signed-in", me }),
        (e) => {
          if (!alive) return;
          if (e instanceof AdminApiError && e.status === 401) router.replace(loginHref(window.location.pathname + window.location.search));
          else if (e instanceof AdminApiError && e.code === "ADMIN_AUTH_UNAVAILABLE") setState({ status: "unavailable" });
          else setState({ status: "error", error: e });
        },
      );
    return () => {
      alive = false;
    };
  }, [attempt, router]);

  useEffect(() => {
    setSessionListener((event) => {
      if (event === "expired") router.replace(loginHref(window.location.pathname + window.location.search, "expired"));
    });
    return () => setSessionListener(null);
  }, [router]);

  const logout = useCallback(async () => {
    try {
      await adminApi().logout();
    } finally {
      adminClient().resetCsrf();
      router.replace(loginHref("", "signed-out"));
    }
  }, [router]);

  const value = useMemo<SessionValue | null>(() => {
    if (state.status !== "signed-in") return null;
    const me = state.me;
    return { me, can: (c) => can(me.role, c), logout };
  }, [state, logout]);


  if (state.status === "checking") return <>{fallback("checking")}</>;
  if (state.status === "unavailable") return <>{fallback("unavailable")}</>;
  if (state.status === "error") return <>{fallback({ error: state.error, retry: () => { setState({ status: "checking" }); setAttempt((a) => a + 1); } })}</>;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
