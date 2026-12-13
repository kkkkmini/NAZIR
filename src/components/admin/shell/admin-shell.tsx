"use client";

import Link from "../ui/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { SettingsModal, type SettingsTab } from "../settings/settings-modal";
import settingsStyles from "../settings/settings-modal.module.css";
import { ROLE_LABEL } from "../model/permissions";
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
  /** 이 메뉴에 속하는 내부 화면(메뉴에는 없지만 활성 표시는 이 메뉴로). */
  owns?: string[];
}

/**
 * 최상위 메뉴 4개(1차 검수 피드백 A2-R16). 예전 화면 경로는 지우지 않고 내부 화면으로 남긴다 — 직접 URL·기존 링크가 그대로 동작한다.
 * - 대시보드: 공연·회차(/shows, 호환 경로)
 * - 예매 관리: 예매(/orders) — 결제·환불·확인 필요 사안은 예매 상세 안에서 처리
 * - 설정 › 서비스 상태·기술 진단: 전체 결제·환불·사안 원장(/payments, /refunds, /review-cases — 기술 진단·호환 경로)
 * - 설정: 관리자 계정·보안(/settings), 작업 기록(/audit), Google Sheets(/sheets), 서비스 상태(/system)
 * 권한이 필요한 하위 화면은 각 화면과 서버가 막는다(메뉴는 숨기지 않고 안내).
 */
export const NAV_ITEMS: NavItem[] = [
  { href: "/admin", label: "대시보드", icon: "home", owns: ["/admin/shows"] },
  { href: "/admin/seats", label: "좌석 관리", icon: "seat" },
  { href: "/admin/orders", label: "예매 관리", icon: "ticket" },
];
/** 설정은 업무 메뉴와 분리해 사이드바 맨 아래(프로필·로그아웃 옆)에 둔다(2차 검수). */
export const SETTINGS_ITEM: NavItem = { href: "/admin/settings", label: "설정", icon: "gear", owns: ["/admin/audit", "/admin/sheets", "/admin/system", "/admin/payments", "/admin/refunds", "/admin/review-cases"] };
export const MANUAL_NAV_ITEMS: NavItem[]=[NAV_ITEMS[0],NAV_ITEMS[2],{href:"/admin/deposits",label:"입금·환불 업무",icon:"card"},NAV_ITEMS[1]];
const ALL_ITEMS = [...MANUAL_NAV_ITEMS, SETTINGS_ITEM];

function under(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function isActive(pathname: string, href: string): boolean {
  const item = ALL_ITEMS.find((i) => i.href === href);
  if (href === "/admin") return pathname === "/admin" || !!item?.owns?.some((o) => under(pathname, o));
  return under(pathname, href) || !!item?.owns?.some((o) => under(pathname, o));
}

/** 콘솔 화면 틀(메뉴·상단바). 세션은 바깥 프로바이더(실서버: AdminSessionProvider, 데모: FixedSessionProvider)가 준다. */
export function ConsoleShell({ children, banner, topbarExtra, manualTransfer=false }: { children: ReactNode; banner?: ReactNode; topbarExtra?: ReactNode;manualTransfer?:boolean }) {
  const { me, logout } = useAdminSession();
  const { base } = useAdminEnv();
  const toast = useToast();
  const rawPath = usePathname();
  const pathname = toCanonicalPath(base, rawPath);
  const [open, setOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [settings,setSettings]=useState<SettingsTab|null>(null);
  const [profileMenu,setProfileMenu]=useState(false);
  function openSettings(tab:SettingsTab){setSettings(tab);setProfileMenu(false);setOpen(false);}
  // 경로가 바뀌면 모바일 메뉴를 닫는다(렌더 중 상태 조정 패턴).
  const [navPath, setNavPath] = useState(pathname);
  if (navPath !== pathname) {
    setNavPath(pathname);
    setOpen(false);
    setSettings(null);
    setProfileMenu(false);
  }
  const nav=manualTransfer?MANUAL_NAV_ITEMS:NAV_ITEMS;
  const current = [...nav,SETTINGS_ITEM].find((i) => isActive(pathname, i.href));
  const doLogout = async () => {
    setLoggingOut(true);
    try {
      await logout();
    } catch (e) {
      // 서버가 로그아웃을 확인하지 못했다 — 세션이 남아 있을 수 있으므로 화면을 옮기지 않는다.
      toast(`로그아웃하지 못했습니다. ${describeError(e)} 세션이 아직 유효할 수 있으니 다시 시도하세요.`, "red");
      setLoggingOut(false);
    }
  };

  return (
    <div className="adm-shell" data-nav-open={open}>
      <a className="adm-skip" href="#adm-main">
        본문으로 건너뛰기
      </a>
      <aside className="adm-sidebar" aria-label="관리자 메뉴" id="adm-sidebar">
        <div className="adm-brand">
          <span className="adm-wordmark">NAZIR</span><small>관리자</small>
        </div>
        <nav className="adm-nav" aria-label="주요 메뉴">
          <div className="adm-nav-group">
            {nav.map((i) => (
              <Link key={i.href} href={i.href} aria-current={isActive(pathname, i.href) ? "page" : undefined}>
                <NavIcon name={i.icon} />
                {i.label}
              </Link>
            ))}
          </div>
        </nav>
        <div className="adm-side-bottom">
          {manualTransfer?<div className={settingsStyles.profileArea} onMouseEnter={()=>setProfileMenu(true)} onMouseLeave={()=>setProfileMenu(false)} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setProfileMenu(false);}} onKeyDown={e=>{if(e.key==="Escape")setProfileMenu(false);}}>
            {profileMenu&&<div className={settingsStyles.menu} id="adm-profile-menu">
              <button type="button" onClick={()=>openSettings("account")}>설정</button>
              <button type="button" onClick={()=>openSettings("admins")}>관리자 관리</button>
              {me.role==="SUPER_ADMIN"&&<button type="button" onClick={()=>openSettings("audit")}>작업 기록</button>}
              <button type="button" disabled={loggingOut} onClick={doLogout}>{loggingOut?"로그아웃 중…":"로그아웃"}</button>
            </div>}
            <div className={settingsStyles.profileRow}><button className={settingsStyles.profileButton} type="button" aria-label="설정 열기" onClick={()=>openSettings("account")}>
              <span className="adm-avatar" aria-hidden="true">{me.name.slice(0,1)}</span>
              <span className="adm-profile-text"><b>{me.name}</b><small>{me.role==="SUPER_ADMIN"?"최고 관리자":"일반 관리자"}</small></span>
            </button><button className={settingsStyles.menuToggle} type="button" aria-label="프로필 메뉴" aria-expanded={profileMenu} aria-controls={profileMenu?"adm-profile-menu":undefined} onClick={()=>setProfileMenu(x=>!x)}>⌃</button></div>
          </div>:<>
          <nav className="adm-nav" aria-label="설정">
            <Link href={SETTINGS_ITEM.href} aria-current={isActive(pathname, SETTINGS_ITEM.href) ? "page" : undefined}>
              <NavIcon name={SETTINGS_ITEM.icon} />
              {SETTINGS_ITEM.label}
            </Link>
          </nav>
          <div className="adm-profile" title="세션은 30분 동안 사용하지 않거나 로그인 후 12시간이 지나면 만료됩니다.">
            <span className="adm-avatar" aria-hidden="true">
              {me.name.slice(0, 1)}
            </span>
            <span className="adm-profile-text">
              <b>{me.name}</b>
              <small>{ROLE_LABEL[me.role]}</small>
            </span>
            <button type="button" className="adm-btn adm-btn-sm adm-btn-ghost" disabled={loggingOut} onClick={doLogout}>
              {loggingOut ? "로그아웃 중…" : "로그아웃"}
            </button>
          </div></>}
        </div>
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
          <span className="adm-topbar-title">{pathname==="/admin/shows"?"회차 관리":current?.label ?? "운영 콘솔"}</span>
          <span className="adm-topbar-spacer" />
          {topbarExtra}
        </header>
        <main className="adm-content" id="adm-main" tabIndex={-1}>
          {children}
        </main>
      </div>
      {settings&&manualTransfer&&<SettingsModal initial={settings} onClose={()=>setSettings(null)}/>}
    </div>
  );
}

export function AdminConsole({ children,manualTransfer=false }: { children: ReactNode;manualTransfer?:boolean }) {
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
        <ConsoleShell manualTransfer={manualTransfer}>{children}</ConsoleShell>
      </AdminSessionProvider>
    </ToastProvider>
  );
}
