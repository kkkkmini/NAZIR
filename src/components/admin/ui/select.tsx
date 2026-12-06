"use client";

/**
 * 공통 드롭다운(2차 검수: 브라우저 기본 select 대체). WAI-ARIA "select-only combobox" 패턴.
 * - 기존 <select>와 같은 모양으로 쓴다: <option value> 자식, onChange(e) → e.target.value. 그래서 화면 코드는 태그 이름만 바뀐다.
 * - 키보드: 닫힘 상태 ↑↓/Enter/Space로 열기, 열림 상태 ↑↓ Home End 이동·Enter/Space 선택·Esc 닫기·Tab 선택 후 이동, 글자 입력으로 찾기.
 * - 포인터: 바깥을 누르면 닫힘. 아래 공간이 부족하면 위로 연다. 항목 높이 36px 이상(터치).
 */
import { Children, isValidElement, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactElement, type ReactNode } from "react";

interface Opt {
  value: string;
  label: string;
  disabled: boolean;
}

function textOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return "";
}

function collect(children: ReactNode): Opt[] {
  const out: Opt[] = [];
  Children.forEach(children, (c) => {
    if (!isValidElement(c)) return;
    const el = c as ReactElement<{ value?: string | number; children?: ReactNode; disabled?: boolean }>;
    if (el.type === "option") out.push({ value: String(el.props.value ?? ""), label: textOf(el.props.children), disabled: !!el.props.disabled });
    else if (el.props.children) out.push(...collect(el.props.children));
  });
  return out;
}

export function Select({
  value,
  onChange,
  children,
  disabled,
  id,
  className,
  style,
  "aria-label": ariaLabel,
  "aria-labelledby": labelledBy,
}: {
  value: string;
  onChange: (e: { target: { value: string } }) => void;
  children: ReactNode;
  disabled?: boolean;
  id?: string;
  className?: string;
  style?: CSSProperties;
  "aria-label"?: string;
  "aria-labelledby"?: string;
}) {
  const opts = useMemo(() => collect(children), [children]);
  const auto = useId();
  const btnId = id ?? `sel-${auto}`;
  const listId = `${btnId}-list`;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [up, setUp] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const typed = useRef({ text: "", at: 0 });
  const current = opts.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);
  useEffect(() => {
    if (open) list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  function show() {
    if (disabled) return;
    const r = btn.current?.getBoundingClientRect();
    const need = Math.min(280, opts.length * 36 + 12);
    setUp(!!r && window.innerHeight - r.bottom < need && r.top > need);
    setActive(Math.max(0, opts.findIndex((o) => o.value === value)));
    setOpen(true);
  }
  function pick(i: number) {
    const o = opts[i];
    if (!o || o.disabled) return;
    setOpen(false);
    btn.current?.focus();
    if (o.value !== value) onChange({ target: { value: o.value } });
  }
  function step(from: number, dir: 1 | -1) {
    let i = from;
    for (let n = 0; n < opts.length; n++) {
      i = Math.min(opts.length - 1, Math.max(0, i + dir));
      if (!opts[i].disabled) return i;
    }
    return from;
  }
  function onKey(e: KeyboardEvent) {
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
        e.preventDefault();
        show();
      }
      return;
    }
    if (e.key === "ArrowDown") setActive((a) => step(a, 1));
    else if (e.key === "ArrowUp") setActive((a) => step(a, -1));
    else if (e.key === "Home") setActive(step(-1, 1));
    else if (e.key === "End") setActive(step(opts.length, -1));
    else if (e.key === "Enter" || e.key === " ") pick(active);
    else if (e.key === "Escape") {
      setOpen(false);
    } else if (e.key === "Tab") {
      pick(active);
      return;
    } else if (e.key.length === 1) {
      const now = Date.now();
      typed.current = { text: (now - typed.current.at > 700 ? "" : typed.current.text) + e.key.toLowerCase(), at: now };
      const i = opts.findIndex((o) => !o.disabled && o.label.toLowerCase().startsWith(typed.current.text));
      if (i >= 0) setActive(i);
      return;
    } else return;
    e.preventDefault();
  }

  return (
    <div className={`adm-dd${className ? ` ${className.replace(/\badm-select\b/, "")}` : ""}`} style={style} ref={root} data-open={open || undefined}>
      <button
        ref={btn}
        id={btnId}
        type="button"
        role="combobox"
        className="adm-dd-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        aria-label={ariaLabel}
        aria-labelledby={labelledBy}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKey}
      >
        <span className="adm-dd-value">{current?.label ?? ""}</span>
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <ul className="adm-dd-list" role="listbox" id={listId} ref={list} data-up={up || undefined} tabIndex={-1} aria-labelledby={labelledBy ?? btnId}>
          {opts.map((o, i) => (
            <li
              key={`${o.value}-${i}`}
              id={`${listId}-${i}`}
              data-index={i}
              role="option"
              aria-selected={o.value === value}
              aria-disabled={o.disabled || undefined}
              data-active={i === active || undefined}
              onPointerEnter={() => setActive(i)}
              // 감싼 <label>의 기본 동작(버튼 다시 클릭 → 목록 재열림)을 막는다.
              onClick={(e) => {
                e.preventDefault();
                pick(i);
              }}
            >
              <span>{o.label}</span>
              {o.value === value && (
                <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                  <path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
