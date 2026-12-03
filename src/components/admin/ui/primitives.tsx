"use client";

import Link from "next/link";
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
export function PageHeader({ title, description, crumbs, actions }: { title: ReactNode; description?: ReactNode; crumbs?: { href: string; label: string }[]; actions?: ReactNode }) {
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

/* ───────── 상태 UI ───────── */
export function LoadingRows({ rows = 6, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div className="adm-table-wrap" aria-busy="true" aria-label="불러오는 중">
      <table className="adm-table">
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
    <div className="adm-state" aria-busy="true">
      <div className="adm-skeleton" style={{ width: 180 }} />
      <span>{label}</span>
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

export function Callout({ tone, title, children }: { tone?: "amber" | "red" | "blue" | "green"; title?: string; children: ReactNode }) {
  return (
    <div className="adm-callout" data-tone={tone} role={tone === "red" ? "alert" : undefined}>
      <div>
        {title && <strong>{title} </strong>}
        {children}
      </div>
    </div>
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
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const first = cardRef.current?.querySelector<HTMLElement>("input,select,textarea,button:not([data-close])");
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
  }, [busy, onClose]);
  return (
    <div
      className="adm-modal"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="adm-modal-card" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={cardRef}>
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
