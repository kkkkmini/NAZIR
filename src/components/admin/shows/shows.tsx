"use client";

import {useState,useRef} from "react";
import {adminClient} from "../api/client";
import {useAdminSession} from "../shell/session";
import {useAsync} from "../ui/hooks";
import { formatDateTime, formatSessionTime, percent } from "../model/format";
import { SALES_STATUS } from "../model/labels";
import Link from "../ui/link";
import { Callout, EmptyState, ErrorState, freshLabel, LoadingRows, PageHeader, StaleNotice, StatusBadge } from "../ui/primitives";
import { useSessionDirectory, type SessionEntry } from "../ui/sessions";
import { SessionMeter, sessionHot, SOLDOUT_SOON_NOTE } from "./session-stats";

/**
 * 공연·회차(읽기 전용). 6개 회차를 카드로 나란히 비교한다 — 시각, 판매 상태, 판매량·잔여, 좌석·주문 이동.
 * 등록·수정·판매 상태 변경은 관리자 API가 없어 제공하지 않는다(BE-01~03).
 */
export function ShowsView({manualTransfer=false}:{manualTransfer?:boolean}={}) {
  const {me}=useAdminSession();
  const control=useAsync(()=>manualTransfer&&me.role==="SUPER_ADMIN"?adminClient().request<{items:{id:string;salesStatus:string}[]}>("/admin/manual-transfer/sales"):Promise.resolve(null),[manualTransfer,me.role]);
  const dir = useSessionDirectory();
  const shows = [...new Map(dir.sessions.map((s) => [s.show.id, s.show])).values()];

  return (
    <>
      <PageHeader
        crumbs={[{ href: "/admin", label: "대시보드" }]}
        title="공연·회차"
        description={`회차별 판매 현황을 비교합니다. 좌석 수는 서버가 조회 시점에 계산한 값입니다.${dir.updatedAt ? ` (${freshLabel(dir.updatedAt)})` : ""}`}
        actions={
          <button type="button" className="adm-btn" onClick={()=>{dir.reload();control.reload();}} disabled={dir.status === "loading"}>
            {dir.status === "loading" ? "갱신 중…" : "새로고침"}
          </button>
        }
      />
      <StaleNotice state={dir} onRetry={dir.reload} what="회차 현황" />
      {dir.status === "error" && !dir.data ? (
        <ErrorState error={dir.error} onRetry={dir.reload} />
      ) : !dir.data ? (
        <LoadingRows rows={6} cols={4} />
      ) : shows.length === 0 ? (
        <EmptyState title="공개된 공연이 없습니다">비공개(준비 중) 공연은 관리자 전용 목록 API가 준비되면 표시됩니다.</EmptyState>
      ) : (
        shows.map((show) => {
          const list = dir.sessions.filter((s) => s.show.id === show.id);
          return (
            <section key={show.id} style={{ marginBottom: 24 }}>
              <div className="adm-section-title">
                <h2>{show.title}</h2>
                {show.status === "CLOSED" && <span className="adm-badge">종료</span>}
                <small>
                  {show.venue.name} · {list.length}회차 · 판매 기간 {formatDateTime(show.salesOpensAt)} ~ {formatDateTime(show.salesClosesAt)}
                </small>
              </div>
              <div className="adm-session-grid">
                {list.map((s) => (
                  <SessionCard key={s.id} s={s} control={manualTransfer&&me.role==="SUPER_ADMIN"?control.data?.items.find(x=>x.id===s.id)?.salesStatus:undefined} onChanged={()=>{control.reload();dir.reload();}}/>
                ))}
              </div>
            </section>
          );
        })
      )}
      <p className="muted" style={{ fontSize: 12, margin: "0 0 14px" }}>
        {SOLDOUT_SOON_NOTE}
      </p>
      {manualTransfer?<><Callout tone="blue">테스트 전용 · 판매 일시 중지/재개만 지원합니다. 기존 주문 및 티켓은 변경하지 않습니다. 판매 기간과 마감 조건은 별도로 적용됩니다.</Callout>{control.status==="error"&&<ErrorState error={control.error} onRetry={control.reload}/>}</>:<Callout tone="blue">공연·회차 등록, 가격 변경, 판매 상태 변경은 개발팀에 요청하세요.</Callout>}
    </>
  );
}

function SessionCard({ s,control,onChanged }: { s: SessionEntry;control?:string;onChanged:()=>void }) {
  const hot = sessionHot(s);
  const rate = percent(s.seats.sold, s.seats.total - s.seats.blocked);
  return (
    <article className="adm-session-card" data-hot={hot ? "true" : undefined} aria-label={`${s.index}회 ${formatSessionTime(s.startsAt)}`}>
      <header>
        <div className="adm-session-when">
          {formatSessionTime(s.startsAt)}
          <small>
            {s.index}회차 · 주문당 최대 {s.maxSeatsPerOrder}매
          </small>
        </div>
        <span className="adm-spacer" />
        {hot ? (
          <span className="adm-badge" data-tone="red">
            매진 임박
          </span>
        ) : (
          <StatusBadge map={SALES_STATUS} value={s.status} />
        )}
      </header>
      <div className="adm-session-nums">
        <strong>{s.seats.available}</strong>
        <span>석 남음</span>
        <span className="adm-spacer" />
        <span>
          판매 {s.seats.sold}석{rate === null ? "" : ` · ${rate}%`}
        </span>
      </div>
      <SessionMeter s={s} />
      <footer>
        <Link className="adm-btn adm-btn-sm adm-btn-primary" href={`/admin/seats?session=${s.id}`}>
          좌석 관리
        </Link>
        <Link className="adm-btn adm-btn-sm" href={`/admin/orders?sessionId=${s.id}`}>
          주문 보기
        </Link>
      </footer>
      {control&&["ON_SALE","PAUSED"].includes(control)&&<SalesToggle key={control} sessionId={s.id} status={control} onChanged={onChanged}/>}
    </article>
  );
}

function SalesToggle({sessionId,status,onChanged}:{sessionId:string;status:string;onChanged:()=>void}){
 const [confirm,setConfirm]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");const lock=useRef(false);
 const target=status==="PAUSED"?"ON_SALE":"PAUSED";
 async function change(){if(lock.current||!confirm)return;lock.current=true;setBusy(true);setError("");try{await adminClient().request("/admin/manual-transfer/sales",{method:"POST",body:{sessionId,salesStatus:target}});setConfirm(false);onChanged();}catch(e){setError(e instanceof Error?e.message:"판매 상태 변경에 실패했습니다.");}finally{lock.current=false;setBusy(false);}}
 return <div className="flex flex-col gap-2"><p>판매 설정: {status==="PAUSED"?"중지":"개방"}</p><label><input type="checkbox" checked={confirm} disabled={busy} onChange={e=>setConfirm(e.target.checked)}/> 신규 주문 {target==="PAUSED"?"중지":"재개"} 확인</label><button type="button" className="adm-btn" disabled={busy||!confirm} onClick={()=>void change()}>{busy?"처리 중…":target==="PAUSED"?"판매 일시 중지":"판매 재개"}</button>{error&&<p role="alert">{error}</p>}</div>;
}
