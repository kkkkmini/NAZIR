"use client";

/** 설정 하위 화면(관리자 계정·작업 기록·Google Sheets·서비스 상태)의 탭과 데모(목표) 화면. */
import { Select } from "../ui/select";
import { useState, type FormEvent } from "react";
import { usePathname } from "next/navigation";
import { useOps } from "../api/context";
import type { HealthState } from "../api/ops";
import { HEALTH_LABEL } from "../dashboard/ops-dashboard";
import { formatDateTime } from "../model/format";
import { AUDIT_ACTION, OUTBOX_FAILURE, textOf } from "../model/labels";
import { ROLE_LABEL } from "../model/permissions";
import { useAsync } from "../ui/hooks";
import Link from "../ui/link";
import { Badge, Callout, EmptyState, ErrorState, LoadingRows, PageHeader, Pagination, useToast } from "../ui/primitives";
import { parseOffset, useQueryState } from "../ui/query-state";

export const SETTINGS_TABS = [
  { href: "/admin/settings", label: "관리자 계정" },
  { href: "/admin/settings/security", label: "보안 설정" },
  { href: "/admin/audit", label: "작업 기록" },
  { href: "/admin/sheets", label: "Google Sheets 연동" },
  { href: "/admin/system", label: "서비스 상태·기술 진단" },
] as const;

export function SettingsTabs() {
  const path = usePathname().replace(/^\/admin\/demo/, "/admin");
  return (
    <nav className="adm-subtabs" aria-label="설정 메뉴">
      {SETTINGS_TABS.map((t) => (
        <Link key={t.href} href={t.href} className="adm-subtab" aria-current={path === t.href ? "page" : undefined}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

/** 기술 진단: 예매 하나에 묶이지 않는 전체 원장. 일반 업무는 예매 상세에서 처리한다. */
export const TECH_CRUMB = { href: "/admin/system", label: "설정 › 서비스 상태·기술 진단" };

export function TechDiagnostics() {
  return (
    <section className="adm-panel" aria-label="기술 진단">
      <div className="adm-panel-head">
        <h2>기술 진단 · 전체 원장</h2>
      </div>
      <div className="adm-panel-body">
        <p className="muted" style={{ margin: "0 0 8px", fontSize: 12.5 }}>
          예매 한 건의 결제·환불·확인 필요 사안은 예매 상세에서 확인하고 처리합니다. 아래는 여러 예매를 가로질러 점검할 때만 쓰는 기술 진단 화면입니다.
        </p>
        <div className="adm-row">
          <Link className="adm-btn adm-btn-sm" href="/admin/review-cases">
            확인 필요 사안 전체
          </Link>
          <Link className="adm-btn adm-btn-sm" href="/admin/payments">
            결제 원장
          </Link>
          <Link className="adm-btn adm-btn-sm" href="/admin/refunds">
            환불 원장
          </Link>
        </div>
      </div>
    </section>
  );
}

export function HealthBadge({ state }: { state: HealthState }) {
  return (
    <span className="adm-badge" data-tone={HEALTH_LABEL[state].tone}>
      {HEALTH_LABEL[state].label}
    </span>
  );
}

/* ───────── 관리자 계정 목록(데모) ───────── */
export function AdminAccounts() {
  const ops = useOps();
  const r = useAsync(() => (ops ? ops.admins() : Promise.resolve(null)), [!!ops]);
  return (
    <section className="adm-panel">
      <div className="adm-panel-head">
        <h2>관리자 계정</h2>
      </div>
      {!ops ? (
        <div className="adm-panel-body muted" style={{ fontSize: 13 }}>
          관리자 목록·추가·역할 변경은 서버 API가 아직 없어 콘솔에서 지원하지 않습니다(BE-06·07). 계정 추가는 개발팀이 관리합니다.
        </div>
      ) : r.status === "error" ? (
        <ErrorState error={r.error} onRetry={r.reload} />
      ) : !r.data ? (
        <LoadingRows rows={3} cols={4} />
      ) : (
        <div className="adm-table-wrap">
          <table className="adm-table adm-table-cards">
            <thead>
              <tr>
                <th>이름</th>
                <th>이메일</th>
                <th>역할</th>
                <th>MFA</th>
                <th>상태</th>
                <th>최근 로그인</th>
              </tr>
            </thead>
            <tbody>
              {r.data.map((a) => (
                <tr key={a.id}>
                  <td className="adm-card-title">
                    <b>{a.name}</b>
                  </td>
                  <td data-label="이메일">{a.email}</td>
                  <td data-label="역할">
                    <Badge tone={a.role === "SUPER_ADMIN" ? "purple" : "blue"}>{ROLE_LABEL[a.role]}</Badge>
                  </td>
                  <td data-label="MFA">{a.mfaEnrolled ? <Badge tone="green">등록</Badge> : <Badge tone="amber">미등록</Badge>}</td>
                  <td data-label="상태">{a.active ? "사용 중" : <span className="muted">비활성</span>}</td>
                  <td data-label="최근 로그인">{formatDateTime(a.lastLoginAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {ops && <div className="adm-panel-body muted" style={{ fontSize: 12 }}>데모 계정입니다. 관리자 추가·역할 변경은 서버 API(BE-06·07)가 준비되면 제공합니다.</div>}
    </section>
  );
}

/* ───────── 작업 기록(데모) ───────── */
const ACTIONS = ["SEAT_BLOCK", "SEAT_UNBLOCK", "RESERVE_RELEASE", "SEAT_MOVE", "REFUND_COMPLETE", "OUTBOX_RETRY", "ADMIN_LOGIN"];

export function ActivityView() {
  const ops = useOps()!;
  const q = useQueryState();
  const text = q.get("q").slice(0, 60);
  const action = ACTIONS.includes(q.get("action")) ? q.get("action") : null;
  const offset = parseOffset(q.get("offset"));
  const [draft, setDraft] = useState(text);
  const limit = 30;
  const r = useAsync(() => ops.activity({ q: text, action, offset, limit }), [text, action, offset]);
  function submit(e: FormEvent) {
    e.preventDefault();
    q.set({ q: draft.trim() || null });
  }
  return (
    <>
      <PageHeader title="작업 기록" description="누가, 언제, 무엇을, 왜 바꿨는지 봅니다. 관리자 이름·예매번호·좌석(예: C5)·사유로 찾을 수 있습니다." />
      <SettingsTabs />
      <form className="adm-searchbar" onSubmit={submit} role="search">
        <input className="adm-input adm-search-input" type="search" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="관리자 이름, 예매번호, 좌석, 사유" aria-label="작업 기록 검색" maxLength={60} />
        <Select className="adm-select" style={{ height: 40 }} value={action ?? ""} onChange={(e) => q.set({ action: e.target.value || null })} aria-label="작업 종류">
          <option value="">모든 작업</option>
          {ACTIONS.map((a) => (
            <option key={a} value={a}>
              {AUDIT_ACTION[a] ?? a}
            </option>
          ))}
        </Select>
        <button className="adm-btn adm-btn-primary" type="submit">
          검색
        </button>
      </form>
      {r.status === "error" && !r.data ? (
        <ErrorState error={r.error} onRetry={r.reload} />
      ) : !r.data ? (
        <LoadingRows cols={6} />
      ) : r.data.items.length === 0 ? (
        <div className="adm-table-wrap">
          <EmptyState title="조건에 맞는 기록이 없습니다" />
        </div>
      ) : (
        <>
          <div className="adm-table-wrap">
            <table className="adm-table adm-table-cards">
              <thead>
                <tr>
                  <th>시각</th>
                  <th>관리자</th>
                  <th>작업</th>
                  <th>대상</th>
                  <th>변경</th>
                  <th>사유</th>
                </tr>
              </thead>
              <tbody>
                {r.data.items.map((a) => (
                  <tr key={a.id}>
                    <td className="time adm-card-title">{formatDateTime(a.at, true)}</td>
                    <td data-label="관리자">
                      <b>{a.adminName}</b>
                    </td>
                    <td data-label="작업">
                      {AUDIT_ACTION[a.action] ?? a.action}
                      {a.result === "FAILED" && (
                        <span className="adm-badge" data-tone="red" style={{ marginLeft: 4 }}>
                          실패
                        </span>
                      )}
                    </td>
                    <td data-label="대상">{a.orderId ? <Link className="adm-link" href={`/admin/orders/${a.orderId}`}>{a.target}</Link> : a.target}</td>
                    <td data-label="변경">{a.before || a.after ? `${a.before ?? "—"} → ${a.after ?? "—"}` : <span className="muted">—</span>}</td>
                    <td data-label="사유">{a.reason ?? <span className="muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination offset={offset} limit={limit} count={r.data.items.length} hasMore={offset + limit < r.data.total} onChange={(o) => q.set({ offset: o || null }, false)} />
        </>
      )}
    </>
  );
}

/* ───────── Google Sheets 연동(데모) ───────── */
export function OpsSheetsView() {
  const ops = useOps()!;
  const r = useAsync(() => ops.sheets(), []);
  const toast = useToast();
  return (
    <>
      <PageHeader
        title="Google Sheets 연동"
        description="예매자 명단이 Google Sheets에 제대로 반영되는지 봅니다. 예매·결제는 Sheets 상태와 관계없이 정상 처리됩니다."
        actions={
          <button type="button" className="adm-btn" onClick={r.reload}>
            새로고침
          </button>
        }
      />
      <SettingsTabs />
      {r.status === "error" && !r.data ? (
        <ErrorState error={r.error} onRetry={r.reload} />
      ) : !r.data ? (
        <LoadingRows rows={3} />
      ) : (
        <>
          <div className="adm-kpi-grid">
            <div className="adm-kpi">
              <div className="adm-kpi-label">연동 상태</div>
              <div className="adm-kpi-value" style={{ fontSize: 20 }}>
                <HealthBadge state={r.data.state} />
              </div>
              <div className="adm-kpi-sub">{r.data.sheetLabel}</div>
            </div>
            <div className="adm-kpi">
              <div className="adm-kpi-label">마지막 반영</div>
              <div className="adm-kpi-value" style={{ fontSize: 18 }}>
                {formatDateTime(r.data.lastSyncedAt)}
              </div>
            </div>
            <div className="adm-kpi">
              <div className="adm-kpi-label">반영됨 · 대기</div>
              <div className="adm-kpi-value">
                {r.data.synced}
                <small> · {r.data.pending}</small>
              </div>
            </div>
            <div className="adm-kpi">
              <div className="adm-kpi-label">실패</div>
              <div className="adm-kpi-value" style={r.data.failed ? { color: "var(--adm-red-fg)" } : undefined}>
                {r.data.failed}
              </div>
            </div>
          </div>
          {r.data.failures.length > 0 ? (
            <section className="adm-panel">
              <div className="adm-panel-head">
                <h2>반영되지 않은 예매 {r.data.failures.length}건</h2>
              </div>
              <ul className="adm-queues">
                {r.data.failures.map((f) => (
                  <li key={f.id}>
                    <div className="adm-queue">
                      <span className="adm-queue-dot" data-tone="amber" aria-hidden="true" />
                      <span className="adm-queue-text">
                        <b>{f.orderNumber ?? "예매 정보 없음"}</b>
                        <small>
                          {textOf(OUTBOX_FAILURE, f.failureCode)} · {formatDateTime(f.at)}
                        </small>
                      </span>
                      {f.retryable ? (
                        <button type="button" className="adm-btn adm-btn-sm" onClick={() => toast("데모에서는 재전송을 실행하지 않습니다. 실제 콘솔에서는 사유와 함께 재전송합니다.")}>
                          다시 보내기
                        </button>
                      ) : (
                        <span className="muted" style={{ fontSize: 12 }}>
                          개발 확인 필요
                        </span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
              <details className="adm-details" style={{ padding: "0 14px 12px" }}>
                <summary>기술 정보</summary>
                <ul className="mono" style={{ fontSize: 12, margin: 0 }}>
                  {r.data.failures.map((f) => (
                    <li key={f.id}>
                      {f.event} · {f.failureCode} · {f.id}
                    </li>
                  ))}
                </ul>
              </details>
            </section>
          ) : (
            <Callout tone="green">모든 예매가 명단에 반영됐습니다.</Callout>
          )}
        </>
      )}
    </>
  );
}

/* ───────── 서비스 상태(데모) ───────── */
export function OpsServiceStatus() {
  const ops = useOps()!;
  const r = useAsync(() => ops.summary(), []);
  return (
    <>
      <PageHeader
        title="서비스 상태"
        description="예매·결제·데이터·Sheets 연동이 정상인지 봅니다. 근거가 없는 항목은 '확인 불가'로 표시합니다."
        actions={
          <button type="button" className="adm-btn" onClick={r.reload}>
            새로고침
          </button>
        }
      />
      <SettingsTabs />
      <TechDiagnostics />
      {r.status === "error" && !r.data ? (
        <ErrorState error={r.error} onRetry={r.reload} />
      ) : !r.data ? (
        <LoadingRows rows={4} />
      ) : (
        <div className="adm-status-grid">
          {r.data.services.map((s) => (
            <section key={s.key} className="adm-panel adm-status-card" data-state={s.state}>
              <div className="adm-panel-head">
                <h2>{s.label}</h2>
                <span className="adm-spacer" />
                <HealthBadge state={s.state} />
              </div>
              <div className="adm-panel-body" style={{ fontSize: 13 }}>
                {s.detail}
              </div>
            </section>
          ))}
        </div>
      )}
      <p className="muted" style={{ fontSize: 12 }}>
        상태 구분: 정상 · 확인 필요 · 장애 · 확인 불가. 실제 콘솔은 서버 상태 요약 API(BE-30) 전까지 기존 모니터링 기록만 보여 줍니다.
      </p>
    </>
  );
}
