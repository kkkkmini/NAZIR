"use client";
import { useEffect, useState, useRef } from "react";
import {
  titles,
  states,
  smsUrl,
  type SmsData,
  type Task,
  type Action,
} from "@/shared/manual-sms";
import { adminClient } from "../api/client";
import { useAsync } from "../ui/hooks";
import Link from "../ui/link";
import { formatDateTime } from "../model/format";
import { Modal } from "../ui/primitives";
const url = "/admin/manual-transfer/sms";
function useMessages(query: string, refreshKey?: number | null) {
  const result = useAsync(
    (signal) => adminClient().request<SmsData>(url + query, { signal }),
    [query, refreshKey],
  );
  const { reload } = result;
  const pending = result.data?.items.some((t) => t.state === "claimed");
  useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(() => {
      if (!document.hidden) reload();
    }, 600000);
    return () => window.clearTimeout(timer);
  }, [pending, reload, result.updatedAt]);
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) reload();
    };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pageshow", refresh);
    window.addEventListener("sms-changed", refresh);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener("sms-changed", refresh);
    };
  }, [reload]);
  return result;
}
function badge(t: Task) {
  return (
    <span className="adm-sms-badge" data-state={t.state}>
      {t.mine && t.state === "claimed" ? "내가 처리 중" : states[t.state]}
    </span>
  );
}
function owner(t: Task) {
  return t.owner && t.at ? (
    <small>
      {t.owner} · {formatDateTime(t.at, true)}
    </small>
  ) : null;
}
function openApp(t: Task) {
  const apple =
    /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  window.location.href = smsUrl(t.phone, t.body, apple);
}
function History({ entries }: { entries: SmsData["history"] }) {
  const latest = entries[0];
  if (!latest) return null;
  return <details style={{borderTop:"1px solid var(--adm-line)",paddingTop:12,marginTop:4}}>
    <summary style={{cursor:"pointer",listStyle:"none",display:"flex",alignItems:"center",justifyContent:"space-between",gap:8,flexWrap:"wrap",fontSize:13}}>
      <span style={{display:"flex",alignItems:"center",gap:6,minWidth:0,flexWrap:"wrap"}}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg><small>{latest.owner} · {formatDateTime(latest.at,true)}</small></span>
      <span style={{display:"flex",alignItems:"center",gap:6}}>발송 기록 {entries.length}건 <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></span>
    </summary>
    <ol style={{listStyle:"none",padding:"0 0 0 12px",margin:"16px 0 0 7px",borderLeft:"1px solid var(--adm-line)",display:"grid",gap:14}}>
      {entries.map((h,i)=><li key={i} style={{position:"relative",display:"grid",gap:4,overflowWrap:"anywhere"}}>
        <span aria-hidden="true" style={{position:"absolute",left:-17,top:5,width:9,height:9,borderRadius:"50%",background:"var(--adm-text-2)"}}/>
        <b style={{fontSize:13}}>{titles[h.kind]} · {h.action==="record"?"사후 기록":"발송 완료"}</b>
        <small>{h.owner} · {formatDateTime(h.at,true)}</small>
      </li>)}
    </ol>
  </details>;
}
function Item({ task: t, ready, history = [] }: { task: Task; ready: boolean; history?: SmsData["history"] }) {
  const [busy, setBusy] = useState(false),
    [feedback, setFeedback] = useState(""),
    [preview, setPreview] = useState(false);
  const lock = useRef(false);
  const owned = t.mine && (t.state === "claimed" || t.state === "check");
  const blocked = t.state === "claimed" && !t.mine;
  async function change(action: Action, launch = false) {
    if (lock.current || !ready) return;
    const question = {
      resend: "이미 발송한 안내입니다. 다시 보내시겠어요?",
      takeover: "이전 담당자에게 미발송을 확인하셨나요? 담당자를 변경합니다.",
      record:
        "이미 발송한 문자임을 확인하셨나요? 현재 담당자 이름으로 완료 기록을 남깁니다.",
      sent: "",
      release: "",
      claim: "",
    }[action];
    if (question && !window.confirm(question)) return;
    lock.current = true;
    setBusy(true);
    setFeedback("");
    try {
      const result = await adminClient().request<SmsData>(url, {
        method: "POST",
        body: { orderId: t.orderId, key: t.key, version: t.version, action },
      });
      const current = result.items.find((x) => x.key === t.key);
      if (
        launch &&
        current?.mine &&
        current.state === "claimed" &&
        current.phone
      ) {
        if (current.body === t.body && current.phone === t.phone)
          openApp(current);
        else
          setFeedback(
            "예매 정보가 바뀌었습니다. 내용을 확인한 후 문자 앱을 열어 주세요.",
          );
      }
    } catch {
      setFeedback(
        "처리 결과를 확인해 주세요. 상태가 바뀌었거나 저장에 실패했습니다.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
      window.dispatchEvent(new Event("sms-changed"));
    }
  }
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback("복사했습니다.");
    } catch {
      setPreview(true);
      setFeedback("길게 눌러 직접 복사해 주세요.");
    }
  }
  return (
    <article className="adm-sms-card">
      <div className="adm-sms-row">
        <b>{titles[t.kind]} 안내</b>
        {badge(t)}
      </div>
      {(t.state !== "sent" || !history.length) && owner(t)}
      <div style={{overflowWrap:"anywhere"}}>
        {t.name}　{t.phone.replace(/^(01\d)(\d{3,4})(\d{4})$/, "$1-$2-$3")}
        <br />
        <small>
          {t.date} · {t.seats}
        </small>
      </div>
      {t.state === "check" && (
        <p>10분간 완료 기록이 없습니다. 이전 발송 여부를 먼저 확인해 주세요.</p>
      )}
      {owned && <b>문자를 보내셨나요?</b>}
      {!t.phone && <p>연락처를 확인할 수 없습니다.</p>}
      <fieldset disabled={busy || !ready} className="adm-sms-buttons">
        {owned ? (
          <>
            <button
              type="button"
              className="adm-btn adm-btn-primary"
              onClick={() => change("sent")}
            >
              보냈어요 · 발송 완료 기록
            </button>
            <button
              type="button"
              className="adm-btn"
              onClick={() => change("release")}
            >
              아직 안 보냈어요
            </button>
            {t.phone && (
              <button
                type="button"
                className="adm-btn"
                onClick={() => openApp(t)}
              >
                문자 앱 다시 열기
              </button>
            )}
          </>
        ) : (
          !blocked &&
          t.phone && (
            <button
              type="button"
              className={
                t.state === "sent" ? "adm-btn" : "adm-btn adm-btn-primary"
              }
              onClick={() =>
                change(
                  t.state === "sent"
                    ? "resend"
                    : t.state === "check"
                      ? "takeover"
                      : "claim",
                  true,
                )
              }
            >
              {t.state === "sent"
                ? "재발송"
                : t.state === "check"
                  ? "인계받고 문자 앱 열기"
                  : "문자 앱 열기 ↗"}
            </button>
          )
        )}
        {t.phone && (
          <button
            type="button"
            className="adm-btn"
            onClick={() => setPreview(!preview)}
          >
            {preview ? "접기" : "미리보기"}
          </button>
        )}
        {!blocked && !owned && t.state !== "sent" && (
          <button
            type="button"
            className="adm-link"
            onClick={() => change("record")}
          >
            이미 보낸 문자로 기록
          </button>
        )}
      </fieldset>
      {owned && (
        <small>
          앱이 열리지 않거나 본문이 비어 있으면 아래에서 복사해 주세요.
        </small>
      )}
      {(owned || preview) && t.phone && (
        <div className="adm-sms-links">
          <button
            type="button"
            className="adm-link"
            onClick={() => copy(t.phone)}
          >
            번호 복사
          </button>
          <button
            type="button"
            className="adm-link"
            onClick={() => copy(t.body)}
          >
            본문 복사
          </button>
          {!owned && !blocked && t.state !== "sent" && (
            <button
              className="adm-link"
              type="button"
              onClick={() => change(t.state === "check" ? "takeover" : "claim")}
            >
              직접 발송 맡기
            </button>
          )}
        </div>
      )}
      {feedback && <small role="status">{feedback}</small>}
      {preview && <div className="adm-sms-body">{t.body}</div>}
      <History entries={history}/>
    </article>
  );
}
export function SmsPanel({
  orderId,
  success = false,
  refreshKey,
}: {
  orderId: string;
  success?: boolean;
  refreshKey?: number | null;
}) {
  const r = useMessages("?orderId=" + orderId, refreshKey);
  if (r.status === "error")
    return (
      <button type="button" className="adm-btn" onClick={r.reload}>
        문자 조회 실패 · 다시 시도
      </button>
    );
  if (!r.data) return <small>문자 정보 조회 중…</small>;
  if (!r.data.items.length && !r.data.history.length) return null;
  const tasks = success
    ? r.data.items.filter((t) => t.kind === "confirmed")
    : r.data.items;
  // History currently identifies the message kind, not the individual task.
  // Keep ambiguous or historical-only records in the order-level timeline.
  const records = success ? [] : r.data.history;
  const unique = (kind: Task["kind"]) => tasks.filter(t => t.kind === kind).length === 1;
  const remaining = records.filter(h => !unique(h.kind));
  return (
    <div className="adm-sms-panel">
      {tasks.map(t => <Item key={t.key} task={t} ready={r.status === "ready"} history={unique(t.kind) ? records.filter(h => h.kind === t.kind) : []}/>)}
      {remaining.length > 0 && <section className="adm-sms-card"><b>예매 전체 발송 기록</b><History entries={remaining}/></section>}
    </div>
  );
}

export function SmsDashboard() {
  const r = useMessages("?count=1");
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="adm-work-shortcut"
        onClick={() => setOpen(true)}
      >
        <span>문자 발송 현황</span>
        <strong>
          {r.data ? "대기·확인 " + r.data.pending + "건" : "조회"}
        </strong>
        <span aria-hidden="true">›</span>
      </button>
      {open && (
        <SmsList
          close={() => {
            setOpen(false);
            r.reload();
          }}
        />
      )}
    </>
  );
}
function SmsList({ close }: { close: () => void }) {
  const r = useMessages("");
  const [filter, setFilter] = useState("todo"),
    [query, setQuery] = useState("");
  const items = r.data?.items ?? [];
  const visible = items
    .filter((t) =>
      filter === "todo"
        ? t.state === "waiting" || t.state === "check"
        : filter === "all" || filter === t.state,
    )
    .filter((t) =>
      (t.number + t.name + t.seats + (t.owner ?? "") + titles[t.kind]).includes(
        query.trim(),
      ),
    );
  return (
    <Modal
      title="문자 발송 현황"
      onClose={close}
      footer={
        <>
          <button className="adm-btn" onClick={r.reload}>
            새로고침
          </button>
          <button className="adm-btn" onClick={close}>
            닫기
          </button>
        </>
      }
    >
      <div className="adm-sms-panel">
        <div className="adm-sms-filters">
          {Object.entries({
            todo: "대기·확인",
            claimed: "처리 중",
            sent: "발송 완료",
            all: "전체",
          }).map(([k, v]) => (
            <button
              key={k}
              type="button"
              aria-pressed={filter === k}
              className={filter === k ? "adm-btn adm-btn-primary" : "adm-btn"}
              onClick={() => setFilter(k)}
            >
              {v}{" "}
              {k === "todo"
                ? r.data?.pending
                : k === "all"
                  ? items.length
                  : items.filter((t) => t.state === k).length}
            </button>
          ))}
        </div>
        <input
          className="adm-input"
          type="search"
          aria-label="문자 검색"
          placeholder="예매자, 예매번호, 좌석, 문자 종류, 담당자"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <small>
          이미 보낸 문자는 예매 상세에서 완료로 기록해 주세요.
        </small>
        {r.status === "error" ? (
          <p>조회에 실패했습니다. 새로고침해 주세요.</p>
        ) : r.status === "loading" ? (
          <p>조회 중…</p>
        ) : !visible.length ? (
          <p>해당하는 문자가 없습니다.</p>
        ) : (
          visible.map((t) => (
            <Link
              className="adm-sms-card"
              key={t.key}
              href={"/admin/orders/" + t.orderId}
            >
              <div className="adm-sms-row">
                <b>
                  {t.name} · {titles[t.kind]}
                </b>
                {badge(t)}
              </div>
              <small>
                {t.number}<br />{t.date} · {t.seats}
              </small>
              {owner(t)}
            </Link>
          ))
        )}
      </div>
    </Modal>
  );
}
