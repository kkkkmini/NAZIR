"use client";

import Link from "../ui/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { ROLE_LABEL, type Capability } from "../model/permissions";
import { toCanonicalPath, useAdminEnv } from "../api/context";
import { describeError } from "../model/errors";
import { ErrorState, LoadingBlock, ToastProvider, useToast } from "../ui/primitives";
import { AdminSessionProvider, useAdminSession } from "./session";

type Icon = "home" | "alert" | "ticket" | "seat" | "order" | "card" | "refund" | "pulse" | "sheet" | "log" | "gear";

const PATHS: Record<Icon, string> = {
  home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  alert: "M12 3 2 20h20L12 3zm0 6v5m0 3v.5",
  ticket: "M3 7a2 2 0 0 0 2-2h14a2 2 0 0 0 2 2v3a2 2 0 0 0 0 4v3a2 2 0 0 0-2 2H5a2 2 0 0 0-2-2v-3a2 2 0 0 0 0-4zM10 5v14",
  seat: "M6 4h12v8H6zM4 12h16v4H4zM6 16v4m12-4v4",
  order: "M5 3h14v18H5zM8 8h8M8 12h8M8 16h5",
  card: "M2 6h20v12H2zM2 10h20M6 15h4",
  refund: "M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4",
  pulse: "M2 12h4l3-7 4 14 3-7h6",
  sheet: "M4 3h16v18H4zM4 9h16M4 15h16M10 3v18",
  log: "M4 4h16v16H4zM8 8h8M8 12h8M8 16h4",
  gear: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zm8 3-2-1 1-2-2-2-2 1-1-2h-3l-1 2-2-1-2 2 1 2-2 1v3l2 1-1 2 2 2 2-1 1 2h3l1-2 2 1 2-2-1-2 2-1z",
};

function NavIcon({ name }: { name: Icon }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

interface NavItem {
  href: string;
  label: string;
  icon: Icon;
  /** 이 권한이 없으면 메뉴를 숨긴다(서버도 403). */
  requires?: Capability;
}

/** Batch 3 이후 기능(판매 상태 변경·결제수단·관리자 계정 목록·종합 매출)은 실제 API가 없어 메뉴에 두지 않는다. */
export const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: "운영",
    items: [
      { href: "/admin", label: "운영 현황", icon: "home" },
      { href: "/admin/review-cases", label: "확인 필요 사안", icon: "alert" },
    ],
  },
  {
    label: "판매",
    items: [
      { href: "/admin/shows", label: "공연·회차", icon: "ticket" },
      { href: "/admin/seats", label: "좌석 관리", icon: "seat" },
      { href: "/admin/orders", label: "주문 관리", icon: "order" },
    ],
  },
  {
    label: "결제·환불",
    items: [
      { href: "/admin/payments", label: "결제 관리", icon: "card" },
      { href: "/admin/refunds", label: "환불 관리", icon: "refund" },
    ],
  },
  {
    label: "시스템",
    items: [
      { href: "/admin/system", label: "시스템 상태", icon: "pulse" },
      { href: "/admin/sheets", label: "Sheets 연동", icon: "sheet", requires: "OUTBOX_RETRY" },
      { href: "/admin/audit", label: "감사 로그", icon: "log", requires: "AUDIT_READ" },
      { href: "/admin/settings", label: "관리자 설정", icon: "gear" },
    ],
  },
];

export function isActive(pathname: string, href: string): boolean {
  if (href === "/admin") return pathname === "/admin";
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** 콘솔 화면 틀(메뉴·상단바). 세션은 바깥 프로바이더(실서버: AdminSessionProvider, 데모: FixedSessionProvider)가 준다. */
export function ConsoleShell({ children, banner, topbarExtra }: { children: ReactNode; banner?: ReactNode; topbarExtra?: ReactNode }) {
  const { me, can, logout } = useAdminSession();
  const { base } = useAdminEnv();
  const toast = useToast();
  const rawPath = usePathname();
  const pathname = toCanonicalPath(base, rawPath);
  const [open, setOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  // 경로가 바뀌면 모바일 메뉴를 닫는다(렌더 중 상태 조정 패턴).
  const [navPath, setNavPath] = useState(pathname);
  if (navPath !== pathname) {
    setNavPath(pathname);
    setOpen(false);
  }
  const current = NAV_GROUPS.flatMap((g) => g.items).find((i) => isActive(pathname, i.href));

  return (
    <div className="adm-shell" data-nav-open={open}>
      <a className="adm-skip" href="#adm-main">
        본문으로 건너뛰기
      </a>
      <aside className="adm-sidebar" aria-label="관리자 메뉴" id="adm-sidebar">
        <div className="adm-brand">
          <span className="adm-brand-mark">N</span>
          <span>
            NAZIR <small>운영 콘솔</small>
          </span>
        </div>
        <nav className="adm-nav">
          {NAV_GROUPS.map((g) => (
            <div className="adm-nav-group" key={g.label}>
              <div className="adm-nav-label">{g.label}</div>
              {g.items
                .filter((i) => !i.requires || can(i.requires))
                .map((i) => (
                  <Link key={i.href} href={i.href} aria-current={isActive(pathname, i.href) ? "page" : undefined}>
                    <NavIcon name={i.icon} />
                    {i.label}
                  </Link>
                ))}
            </div>
          ))}
        </nav>
        <div className="adm-sidebar-foot muted">세션은 30분 동안 사용하지 않거나 로그인 후 12시간이 지나면 만료됩니다.</div>
      </aside>
      <div className="adm-scrim" onClick={() => setOpen(false)} aria-hidden="true" />
      <div className="adm-main">
        {banner}
        <header className="adm-topbar">
          <button type="button" className="adm-btn adm-btn-ghost adm-menu-btn" aria-label={open ? "메뉴 닫기" : "메뉴 열기"} aria-expanded={open} aria-controls="adm-sidebar" onClick={() => setOpen((o) => !o)}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d={open ? "M6 6l12 12M18 6 6 18" : "M4 7h16M4 12h16M4 17h16"} />
            </svg>
          </button>
          <span className="adm-topbar-title">{current?.label ?? "운영 콘솔"}</span>
          <span className="adm-topbar-spacer" />
          {topbarExtra}
          <div className="adm-who">
            <span className="adm-who-name">{me.name}</span>
            <span className="adm-badge" data-tone={me.role === "SUPER_ADMIN" ? "purple" : "gray"}>
              {ROLE_LABEL[me.role]}
            </span>
          </div>
          <button
            type="button"
            className="adm-btn adm-btn-sm"
            disabled={loggingOut}
            onClick={async () => {
              setLoggingOut(true);
              try {
                await logout();
              } catch (e) {
                // 서버가 로그아웃을 확인하지 못했다 — 세션이 남아 있을 수 있으므로 화면을 옮기지 않는다.
                toast(`로그아웃하지 못했습니다. ${describeError(e)} 세션이 아직 유효할 수 있으니 다시 시도하세요.`, "red");
                setLoggingOut(false);
              }
            }}
          >
            {loggingOut ? "로그아웃 중…" : "로그아웃"}
          </button>
        </header>
        <main className="adm-content" id="adm-main" tabIndex={-1}>
          {children}
        </main>
      </div>
    </div>
  );
}

export function AdminConsole({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <AdminSessionProvider
        fallback={(s) =>
          s === "checking" ? (
            <div className="adm-auth">
              <LoadingBlock label="관리자 세션을 확인하는 중…" />
            </div>
          ) : s === "unavailable" ? (
            <div className="adm-auth">
              <div className="adm-auth-card">
                <h1>관리자 기능을 사용할 수 없습니다</h1>
                <p>이 환경에서는 서버가 관리자 인증을 비활성화했습니다(운영·미승인 배포 환경). 콘솔에서 이를 우회할 수 없습니다.</p>
              </div>
            </div>
          ) : (
            <div className="adm-auth">
              <ErrorState error={s.error} onRetry={s.retry} title="관리자 세션을 확인하지 못했습니다" />
            </div>
          )
        }
      >
        <ConsoleShell>{children}</ConsoleShell>
      </AdminSessionProvider>
    </ToastProvider>
  );
}
