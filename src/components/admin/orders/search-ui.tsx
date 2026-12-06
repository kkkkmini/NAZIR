"use client";

import { useEffect, useRef, type FormEvent, type ReactNode } from "react";

/** R42 예매 관리 검색 공통 부품 — 데모·운영이 같은 모양을 쓰고, 지원 범위만 다르게 넘긴다. */

export function SearchField({ value, onChange, onSubmit, onClear, placeholder, label, children }: { value: string; onChange: (v: string) => void; onSubmit: () => void; onClear: () => void; placeholder: string; label: string; children?: ReactNode }) {
  return (
    <form
      className="adm-sfield"
      role="search"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <svg className="adm-sfield-icon" viewBox="0 0 20 20" width="16" height="16" aria-hidden="true">
        <circle cx="9" cy="9" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
        <path d="M13.2 13.2 17 17" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
      <input className="adm-sfield-input" type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={label} maxLength={60} autoComplete="off" enterKeyHint="search" />
      {value && (
        <button type="button" className="adm-sfield-clear" aria-label="검색어 지우기" onClick={onClear}>
          ×
        </button>
      )}
      {children}
    </form>
  );
}

export function QuickTabs<K extends string>({ tabs, value, onChange, label }: { tabs: { key: K; label: string; hint?: string }[]; value: K; onChange: (k: K) => void; label: string }) {
  return (
    <nav className="adm-qtabs" aria-label={label}>
      {tabs.map((t) => (
        <button key={t.key} type="button" className="adm-qtab" aria-current={value === t.key ? "true" : undefined} title={t.hint} onClick={() => onChange(t.key)}>
          {t.label}
        </button>
      ))}
    </nav>
  );
}

export function FilterToggle({ count, open, onToggle }: { count: number; open: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="adm-ftoggle" aria-expanded={open} aria-haspopup="dialog" onClick={onToggle} data-active={count > 0 ? "true" : undefined}>
      <svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true">
        <path d="M3 5h14M6 10h8M8.5 15h3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
      필터{count > 0 && <span className="adm-ftoggle-n">{count}</span>}
    </button>
  );
}

/** PC: 검색창 아래 팝오버, 모바일: 하단 시트(CSS). 바깥 클릭·Esc로 닫힘, 모달 중첩 없음. */
export function FilterPanel({ open, onClose, onReset, children }: { open: boolean; onClose: () => void; onReset: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const down = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (ref.current && !ref.current.contains(t) && !t.closest(".adm-ftoggle") && !t.closest(".adm-select-pop, [role=listbox]")) onClose();
    };
    window.addEventListener("keydown", key);
    window.addEventListener("mousedown", down);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("mousedown", down);
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <>
      <div className="adm-fpanel-scrim" onClick={onClose} aria-hidden="true" />
      <div className="adm-fpanel" role="dialog" aria-label="상세 필터" ref={ref}>
        <div className="adm-fpanel-head">
          <b>상세 필터</b>
          <button type="button" className="adm-btn adm-btn-ghost adm-btn-sm" onClick={onClose} data-close>
            닫기
          </button>
        </div>
        <div className="adm-fpanel-body">{children}</div>
        <div className="adm-fpanel-foot">
          <button type="button" className="adm-btn adm-btn-ghost" onClick={onReset}>
            필터 초기화
          </button>
          <button type="button" className="adm-btn adm-btn-primary" onClick={onClose}>
            결과 보기
          </button>
        </div>
      </div>
    </>
  );
}

export function AppliedChips({ items, onReset }: { items: { key: string; label: string; onRemove: () => void }[]; onReset: () => void }) {
  if (items.length === 0) return null;
  return (
    <div className="adm-applied" aria-label="적용된 조건">
      {items.map((i) => (
        <span key={i.key} className="adm-applied-chip">
          {i.label}
          <button type="button" aria-label={`${i.label} 조건 제거`} onClick={i.onRemove}>
            ×
          </button>
        </span>
      ))}
      <button type="button" className="adm-applied-reset" onClick={onReset}>
        모두 지우기
      </button>
    </div>
  );
}
