"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AdminApiError, adminClient, setSessionListener, setReauthListener, type AdminMe } from "../api/client";
import { adminApi } from "../api/endpoints";
import { ReauthDialog } from "./reauth-dialog";
import { can, type Capability } from "../model/permissions";

type SessionState = { status: "checking" } | { status: "signed-in"; me: AdminMe } | { status: "unavailable" } | { status: "error"; error: unknown };

interface SessionValue {
  me: AdminMe;
  can: (c: Capability) => boolean;
  /** 실패하면 예외를 던진다 — 서버가 세션을 끝냈다고 확인되지 않으면 로그인 화면으로 이동하지 않는다. */
  logout: () => Promise<void>;
  refreshProfile?: () => Promise<void>;
}

/**
 * 로그아웃 성공 판정: 서버 200, 또는 401(세션이 이미 없음 — 결과적으로 로그아웃 상태)만 성공으로 본다.
 * 네트워크 오류·5xx·CSRF 거부 등은 세션이 서버에 남아 있을 수 있으므로 실패로 돌려준다(화면 이동 없음).
 */
export async function performLogout(call: () => Promise<unknown>): Promise<void> {
  try {
    await call();
  } catch (e) {
    if (e instanceof AdminApiError && e.status === 401) return;
    throw e;
  }
}

/** 고정 세션 제공자 — /admin/demo 전용(서버 세션 없음, 데모 어댑터와만 쓰인다). 실서버 콘솔은 AdminSessionProvider만 쓴다. */
export function FixedSessionProvider({ me, onLogout, children }: { me: AdminMe; onLogout: () => Promise<void>; children: ReactNode }) {
  const value = useMemo<SessionValue>(() => ({ me, can: (c) => can(me.role, c), logout: onLogout }), [me, onLogout]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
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
  const [reauthOpen,setReauthOpen]=useState(false);
  const pendingReauth=useRef<{promise:Promise<boolean>;resolve:(ok:boolean)=>void}|null>(null);
  const finishReauth=useCallback((ok:boolean)=>{
    const pending=pendingReauth.current;pendingReauth.current=null;
    setReauthOpen(false);pending?.resolve(ok);
  },[]);
  useEffect(()=>{
    setReauthListener(()=>{
      if(pendingReauth.current)return pendingReauth.current.promise;
      let resolve!:(ok:boolean)=>void;
      const promise=new Promise<boolean>(done=>{resolve=done;});
      pendingReauth.current={promise,resolve};setReauthOpen(true);return promise;
    });
    return ()=>{setReauthListener(null);pendingReauth.current?.resolve(false);pendingReauth.current=null;};
  },[]);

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
    finishReauth(false);
    await performLogout(() => adminApi().logout());
    adminClient().resetCsrf();
    router.replace(loginHref("", "signed-out"));
  }, [router,finishReauth]);

  const refreshProfile=useCallback(async()=>{try{const me=await adminClient().me();setState({status:"signed-in",me});}catch{/* Keep the current session UI on transient read failure. */}},[]);
  const value = useMemo<SessionValue | null>(() => {
    if (state.status !== "signed-in") return null;
    const me = state.me;
    return { me, can: (c) => can(me.role, c), logout, refreshProfile };
  }, [state, logout, refreshProfile]);


  if (state.status === "checking") return <>{fallback("checking")}</>;
  if (state.status === "unavailable") return <>{fallback("unavailable")}</>;
  if (state.status === "error") return <>{fallback({ error: state.error, retry: () => { setState({ status: "checking" }); setAttempt((a) => a + 1); } })}</>;
  return <Ctx.Provider value={value}>{children}{reauthOpen&&<ReauthDialog onFinish={finishReauth}/>}</Ctx.Provider>;
}
