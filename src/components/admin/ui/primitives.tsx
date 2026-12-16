"use client";

import Link from "./link";
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { describeError } from "../model/errors";
import { labelOf, type LabelDef, type Tone } from "../model/labels";

/* ───────── 배지 ───────── */
export function Badge({ tone = "gray", children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span className="adm-badge" data-tone={tone} title={title}>
      {children}
    </span>
  );
}

export function StatusBadge({ map, value }: { map: Record<string, LabelDef>; value: string | null | undefined }) {
  const def = labelOf(map, value);
  return (
    <Badge tone={def.tone} title={value ?? undefined}>
      {def.label}
    </Badge>
  );
}

/* ───────── 페이지 헤더 ───────── */
/**
 * 페이지 머리. 최상위 화면(경로 없음)은 상단바가 이미 메뉴 이름을 보여 주므로 제목을 화면 낭독기용으로만 두고
 * 반복 설명도 그리지 않는다(2차 검수). 상세 화면(crumbs 있음)은 대상 이름·설명을 그대로 보인다.
 */
export function PageHeader({ title, description, crumbs, actions }: { title: ReactNode; description?: ReactNode; crumbs?: { href: string; label: string }[]; actions?: ReactNode }) {
  if (!crumbs || crumbs.length === 0)
    return (
      <div className="adm-page-head" data-compact="true">
        <h1 className="adm-sr-only">{title}</h1>
        {actions && <div className="adm-actions">{actions}</div>}
      </div>
    );
  return (
    <div className="adm-page-head">
      <div>
        {crumbs && crumbs.length > 0 && (
          <nav className="adm-crumb" aria-label="경로">
            {crumbs.map((c, i) => (
              <span key={c.href}>
                {i > 0 && " / "}
                <Link href={c.href}>{c.label}</Link>
              </span>
            ))}
          </nav>
        )}
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="adm-actions">{actions}</div>}
    </div>
  );
}

/** Shared compact refresh control; native button preserves keyboard and screen-reader access. */
export function RefreshButton({onClick,disabled=false}:{onClick:()=>void;disabled?:boolean}) {
  return <button type="button" className="adm-refresh-icon" aria-label="새로고침" title={disabled?"갱신 중":"새로고침"} onClick={onClick} disabled={disabled}><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5"/><path d="M5.1 8a8 8 0 0 1 13.2-3L20 7M4 17l1.7 2A8 8 0 0 0 18.9 16"/></svg></button>;
}

/* ───────── 상태 UI ───────── */
export function LoadingRows({ rows = 6, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div className="adm-table-wrap adm-loadingRows" role="status" aria-busy="true" aria-label="불러오는 중">
      <table className="adm-table" aria-hidden="true">
        <tbody>
          {Array.from({ length: rows }, (_, r) => (
            <tr key={r}>
              {Array.from({ length: cols }, (_, c) => (
                <td key={c}>
                  <div className="adm-skeleton" style={{ width: `${50 + ((r * 7 + c * 13) % 40)}%` }} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function LoadingBlock({ label = "불러오는 중…" }: { label?: string }) {
  return (
    <div className="adm-loadingBlock" role="status" aria-busy="true" aria-label={label}>
      <span className="adm-loadingSpinner" aria-hidden="true" />
      <span className="adm-loadingLabel">{label}</span>
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="adm-state">
      <strong>{title}</strong>
      {children && <span>{children}</span>}
    </div>
  );
}

export function ErrorState({ error, onRetry, title = "불러오지 못했습니다" }: { error: unknown; onRetry?: () => void; title?: string }) {
  return (
    <div className="adm-state" role="alert">
      <strong>{title}</strong>
      <span>{describeError(error)}</span>
      {onRetry && (
        <button type="button" className="adm-btn adm-btn-sm" onClick={onRetry}>
          다시 시도
        </button>
      )}
    </div>
  );
}

export function Callout({ tone, title, children, action }: { tone?: "amber" | "red" | "blue" | "green"; title?: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="adm-callout" data-tone={tone} role={tone === "red" ? "alert" : undefined}>
      <div style={{ flex: 1, minWidth: 0 }}>
        {title && <strong>{title} </strong>}
        {children}
      </div>
      {action}
    </div>
  );
}

/** "14:05 기준" — 마지막 조회 성공 시각(KST). */
export function freshLabel(at: number | null): string {
  if (!at) return "";
  const t = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(new Date(at));
  return `${t} 기준`;
}

/**
 * 재조회 실패 안내. 이전 데이터를 계속 보여줄 때 '최신이 아님'과 기준 시각을 분명히 밝힌다.
 * 화면은 이 안내와 함께 변경 작업 버튼을 막는 것이 좋다(오래된 상태로 판단하지 않도록).
 */
export function StaleNotice({ state, onRetry, what = "정보" }: { state: { stale: boolean; error: unknown; updatedAt: number | null }; onRetry: () => void; what?: string }) {
  if (!state.stale) return null;
  return (
    <Callout
      tone="red"
      title={`최신 ${what}를 불러오지 못했습니다.`}
      action={
        <button type="button" className="adm-btn adm-btn-sm" onClick={onRetry}>
          다시 시도
        </button>
      }
    >
      아래는 {freshLabel(state.updatedAt) || "이전 조회"} 화면이며 현재 상태와 다를 수 있습니다. {describeError(state.error)}
    </Callout>
  );
}

/* ───────── 페이지네이션 (offset/limit + hasMore; 서버가 전체 건수를 주지 않는다) ───────── */
export function Pagination({ offset, limit, count, hasMore, onChange, maxOffset = 10000 }: { offset: number; limit: number; count: number; hasMore: boolean; onChange: (offset: number) => void; maxOffset?: number }) {
  const from = count === 0 ? 0 : offset + 1;
  const to = offset + count;
  const nextOffset = offset + limit;
  return (
    <div className="adm-table-foot">
      <span>{count === 0 ? "결과 없음" : `${from.toLocaleString("ko-KR")}–${to.toLocaleString("ko-KR")}번째 항목${hasMore ? " (다음 페이지 있음)" : ""}`}</span>
      <span className="adm-spacer" />
      <button type="button" className="adm-btn adm-btn-sm" disabled={offset === 0} onClick={() => onChange(Math.max(0, offset - limit))}>
        이전
      </button>
      <button type="button" className="adm-btn adm-btn-sm" disabled={!hasMore || nextOffset > maxOffset} onClick={() => onChange(nextOffset)}>
        다음
      </button>
    </div>
  );
}

/* ───────── 모달 ───────── */
export function Modal({ title, description, onClose, children, footer, busy }: { title: string; description?: ReactNode; onClose: () => void; children?: ReactNode; footer: ReactNode; busy?: boolean }) {
  const titleId = useId();
  const cardRef = useRef<HTMLDivElement>(null);
  // onClose·busy는 렌더마다 바뀔 수 있다 — 최신 값은 ref로 읽고, 포커스 이동·키 처리 설정은 열릴 때 한 번만 한다
  // (입력할 때마다 포커스가 첫 칸으로 튀지 않도록).
  const latest = useRef({ busy, onClose });
  useEffect(() => {
    latest.current = { busy, onClose };
  });
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const card = cardRef.current;
    const focusables = () => Array.from(card?.querySelectorAll<HTMLElement>('a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex]:not([tabindex="-1"])') ?? []);
    const first = card?.querySelector<HTMLElement>("input:not(:disabled),select:not(:disabled),textarea:not(:disabled),button:not([data-close]):not(:disabled)");
    (first ?? card)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !latest.current.busy) latest.current.onClose();
      if (e.key !== "Tab") return;
      // 포커스를 모달 안에 가둔다(Tab / Shift+Tab 순환).
      const list = focusables();
      if (list.length === 0) return;
      const a = list[0];
      const z = list[list.length - 1];
      if (e.shiftKey && (document.activeElement === a || !card?.contains(document.activeElement))) {
        e.preventDefault();
        z.focus();
      } else if (!e.shiftKey && document.activeElement === z) {
        e.preventDefault();
        a.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      prev?.focus?.();
    };
  }, []);
  return (
    <div
      className="adm-modal"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="adm-modal-card" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={cardRef} tabIndex={-1}>
        <header>
          <h2 id={titleId}>{title}</h2>
          {description && <p>{description}</p>}
        </header>
        {children && <div className="adm-modal-body">{children}</div>}
        <footer>{footer}</footer>
      </div>
    </div>
  );
}

/**
 * 확인 모달: 주요 변경 작업 전 대상·결과를 보여주고, 진행 중에는 닫기·재실행을 막는다.
 * confirmPhrase가 있으면 그 문구를 그대로 입력해야 실행된다(되돌릴 수 없는 작업).
 */
export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  tone = "primary",
  busy,
  error,
  onConfirm,
  onClose,
  children,
  confirmDisabled,
  confirmPhrase,
}: {
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  tone?: "primary" | "danger";
  busy: boolean;
  error?: unknown;
  onConfirm: () => void;
  onClose: () => void;
  children?: ReactNode;
  confirmDisabled?: boolean;
  confirmPhrase?: string;
}) {
  const [phrase, setPhrase] = useState("");
  const phraseOk = !confirmPhrase || phrase.trim() === confirmPhrase;
  return (
    <Modal
      title={title}
      description={description}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <button type="button" className="adm-btn" data-close onClick={onClose} disabled={busy}>
            취소
          </button>
          <button type="button" className={`adm-btn ${tone === "danger" ? "adm-btn-danger" : "adm-btn-primary"}`} onClick={onConfirm} disabled={busy || confirmDisabled || !phraseOk}>
            {busy ? "처리 중…" : confirmLabel}
          </button>
        </>
      }
    >
      {children}
      {confirmPhrase && (
        <div className="adm-field">
          <label>
            확인을 위해 <strong>{confirmPhrase}</strong> 를 입력하세요
          </label>
          <input className="adm-input" value={phrase} onChange={(e) => setPhrase(e.target.value)} autoComplete="off" />
        </div>
      )}
      {error != null && (
        <Callout tone="red" title="처리하지 못했습니다.">
          {describeError(error)}
        </Callout>
      )}
    </Modal>
  );
}

/* ───────── 토스트 ───────── */
interface Toast {
  id: number;
  text: string;
  tone?: "red";
}
const ToastCtx = createContext<(text: string, tone?: "red") => void>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);
  const push = useCallback((text: string, tone?: "red") => {
    const id = ++seq.current;
    setToasts((t) => [...t, { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="adm-toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className="adm-toast" data-tone={t.tone}>
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export function useToast() {
  return useContext(ToastCtx);
}

/* ───────── 식별자 표시 ───────── */
export function IdText({ id, href }: { id: string | null | undefined; href?: string }) {
  if (!id) return <span className="muted">—</span>;
  const short = id.slice(0, 8);
  return href ? (
    <Link className="adm-link mono" href={href} title={id}>
      {short}
    </Link>
  ) : (
    <span className="mono" title={id}>
      {short}
    </span>
  );
}

/** 사유 입력: 서버 규칙(1~300자, 줄바꿈 불가) + 개인정보 입력 금지 안내 */
export function ReasonField({ value, onChange, label = "사유", hint, error }: { value: string; onChange: (v: string) => void; label?: string; hint?: string; error?: string | null }) {
  const id = useId();
  return (
    <div className="adm-field">
      <label htmlFor={id}>{label}</label>
      <input id={id} className="adm-input" value={value} maxLength={300} onChange={(e) => onChange(e.target.value.replace(/[\r\n]/g, " "))} autoComplete="off" />
      <span className="adm-hint">{hint ?? "감사 로그에 남습니다. 고객 이름·연락처 등 개인정보를 적지 마세요. (최대 300자)"}</span>
      {error && <span className="adm-hint" style={{ color: "var(--adm-red-fg)" }}>{error}</span>}
    </div>
  );
}
