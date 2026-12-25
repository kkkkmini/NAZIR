"use client";

import { AppliedChips, FilterPanel, FilterToggle, QuickTabs, SearchField } from "./search-ui";
import { withFrom } from "../model/back";
import { Select } from "../ui/select";
import { useEffect, useState } from "react";
import { useAdminApi, useOps } from "../api/context";
import { BookingSearch } from "./booking-search";
import { PAGE_SIZE_DEFAULT } from "../api/endpoints";
import { ORDER_STATUSES } from "../api/types";
import { formatDateTime, formatWon, ORDER_NUMBER_RE, UUID_RE } from "../model/format";
import {manualStatus} from "../model/manual-order-ux";
import {Badge} from "../ui/primitives";
import { ORDER_STATUS, labelOf } from "../model/labels";
import { useAsync } from "../ui/hooks";
import Link, { useAdminRouter } from "../ui/link";
import { Callout, EmptyState, ErrorState, freshLabel, LoadingRows, PageHeader, Pagination, RefreshButton, StaleNotice, StatusBadge } from "../ui/primitives";
import { oneOf, parseOffset, useQueryState } from "../ui/query-state";
import { useSessionDirectory } from "../ui/sessions";

/** 주문 목록. 고객 문의 대응 순서(주문번호 → 상태 → 예매자 → 회차·금액)로 열을 둔다. 고객 정보는 서버 마스킹 값만. */
export function OrdersList({manualTransfer=false}:{manualTransfer?:boolean}={}) {
  return useOps() ? <BookingSearch /> : <LiveOrdersList manualTransfer={manualTransfer}/>;
}

/** 실서버: 서버가 지원하는 주문번호·상태·회차 조회만. 이름·전화번호 검색은 서버 검색 API(BE-20) 전까지 제공하지 않는다. */
const LIVE_TAB_STATUS: string[] = ["PENDING","PAID", "REVIEW_REQUIRED", "REFUNDED"];

function LiveOrdersList({manualTransfer}:{manualTransfer:boolean}) {
  const api = useAdminApi();
  const router = useAdminRouter();
  const q = useQueryState();
  const dir = useSessionDirectory();
  const status = oneOf(q.get("status"), manualTransfer ? [...ORDER_STATUSES,"REFUND_ACTIVE"] : ORDER_STATUSES);
  const orderNumber = ORDER_NUMBER_RE.test(q.get("orderNumber")) ? q.get("orderNumber") : null;
  const sessionId = UUID_RE.test(q.get("sessionId")) ? q.get("sessionId") : null;
  const offset = parseOffset(q.get("offset"));
  const [draft, setDraft] = useState(orderNumber ?? "");
  // Contact search text lives only in component memory, never URL or persistent storage.
  const [contactQuery,setContactQuery]=useState("");
  const [draftError, setDraftError] = useState<string | null>(null);
  const [panel, setPanel] = useState(false);
  const tabs=manualTransfer?[{key:"all",label:"전체"},{key:"PENDING",label:"입금 대기"},{key:"PAID",label:"예매 확정"},{key:"REFUND_ACTIVE",label:"환불 대기·진행"},{key:"REFUNDED",label:"전액 환불"},{key:"CANCELED",label:"취소"},{key:"EXPIRED",label:"만료"}]:[{key:"all",label:"전체"},{key:"PENDING",label:"입금·결제 대기"},{key:"PAID",label:"예매 완료"},{key:"REVIEW_REQUIRED",label:"검토 필요"},{key:"REFUNDED",label:"환불 완료"}];
  const visibleStatuses=manualTransfer?tabs.map(t=>t.key):LIVE_TAB_STATUS;

  const listStatus=manualTransfer&&status==="PAID"?"MANUAL_CONFIRMED":status;
  const list = useAsync(() => api.orders({ status:listStatus, orderNumber:contactQuery?null:orderNumber, q:contactQuery||null,sessionId, offset, limit: PAGE_SIZE_DEFAULT }), [listStatus, orderNumber,contactQuery, sessionId, offset]);
  useEffect(()=>{if(contactQuery)return;const timer=window.setInterval(()=>{if(document.visibilityState==="visible")list.reload();},10000);return ()=>window.clearInterval(timer);},[list.reload,contactQuery]);
  const sessionLabel = (id: string) => {
    const s = dir.byId.get(id);
    return s ? `${s.index}회차 · ${s.short}` : null;
  };

  function search() {
    const v = draft.trim();
    if(v.length>60||v.length===1||(/^[\d\s()+-]+$/.test(v)&&v.replace(/\D/g,"").length<4)){setDraftError("검색어는 2~60자로 입력하세요. 전화번호는 4자리 이상 입력하세요.");return;}
    setDraftError(null);
    if(/^NZ-[0-9]{6}-[0-9]+$/i.test(v)&&ORDER_NUMBER_RE.test(v)){setContactQuery("");q.set({orderNumber:v.toUpperCase()});}
    else{setContactQuery(v);q.set({orderNumber:null,offset:null});}
  }

  return (
    <>
      <PageHeader
        title="예매 관리"
        description={manualTransfer?"전체 예매를 조회하고 고객 문의에 대응합니다.":"이름·전화번호·예매번호로 찾고 상태·회차로 좁혀 봅니다."}
      />
      <div className="adm-finder">
        <div className="adm-finder-top">
          <SearchField
            value={draft}
            onChange={setDraft}
            onSubmit={() => search()}
            onClear={() => {
              setDraft("");
              setDraftError(null);
              setContactQuery("");
              q.set({ orderNumber: null });
            }}
            placeholder="이름, 전화번호, 예매번호 검색"
            label="예매 검색"
          >
            <button className="adm-btn adm-btn-sm" type="submit">검색</button>
            <FilterToggle count={status && !visibleStatuses.includes(status) ? 1 : 0} open={panel} onToggle={() => setPanel(!panel)} />
          </SearchField>
          <FilterPanel open={panel} onClose={() => setPanel(false)} onReset={() => q.set({ status: null })}>
            <div className="adm-filter">
              <span>세부 주문 상태</span>
              <Select className="adm-select" aria-label="세부 주문 상태" value={status ?? ""} onChange={(e) => q.set({ status: e.target.value || null })}>
                <option value="">전체</option>
                {manualTransfer&&<option value="REFUND_ACTIVE">환불 대기·진행</option>}
                {ORDER_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {labelOf(ORDER_STATUS, s).label}
                  </option>
                ))}
              </Select>
            </div>

          </FilterPanel>
        </div>
        <div className="adm-finder-bar">
          <QuickTabs
            label="주문 상태"
            value={status && visibleStatuses.includes(status) ? status : "all"}
            onChange={(k) => q.set({ status: k === "all" ? null : k })}
            tabs={tabs}
          />
          <Select className="adm-select adm-finder-session" aria-label="공연 회차" value={sessionId ?? ""} onChange={(e) => q.set({ sessionId: e.target.value || null })}>
            <option value="">전체 회차</option>
            {sessionId && !dir.byId.has(sessionId) && <option value={sessionId}>선택한 회차</option>}
            {dir.sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.index}회 · {s.short}
              </option>
            ))}
          </Select>
        </div>
        <AppliedChips
          items={[
            ...(contactQuery ? [{key:"q",label:"연락처·예매 검색",onRemove:()=>{setDraft("");setContactQuery("");q.set({offset:null});}}] : []),
            ...(orderNumber&&!contactQuery ? [{ key: "n", label: `예매번호: ${orderNumber}`, onRemove: () => (setDraft(""), q.set({ orderNumber: null })) }] : []),
            ...(status && !visibleStatuses.includes(status) ? [{ key: "s", label: `상태: ${labelOf(ORDER_STATUS, status).label}`, onRemove: () => q.set({ status: null }) }] : []),
          ]}
          onReset={() => {
            setDraft("");
            setContactQuery("");
            q.set({ status: null, orderNumber: null, sessionId: null });
          }}
        />
      </div>
      
      <div className="adm-list-toolbar">{list.data && <p className="adm-result-count" aria-live="polite">검색 결과 {list.data.items.length}{list.data.hasMore ? "+" : ""}건(이 페이지)</p>}<div className="adm-refresh-group"><span className="adm-fresh">{list.status === "loading" ? "조회 중…" : freshLabel(list.updatedAt)}</span><RefreshButton onClick={list.reload} disabled={list.status === "loading"}/></div></div>
      {draftError && <Callout tone="red">{draftError}</Callout>}
      <StaleNotice state={list} onRetry={list.reload} what="주문 목록" />
      {list.status === "error" && !list.data ? (
        <div className="adm-table-wrap">
          <ErrorState error={list.error} onRetry={list.reload} />
        </div>
      ) : !list.data ? (
        <LoadingRows cols={7} />
      ) : list.data.items.length === 0 ? (
        <div className="adm-table-wrap">
          <EmptyState title="조건에 맞는 주문이 없습니다">{orderNumber||contactQuery ? "검색어와 회차·상태 조건을 확인하세요." : null}</EmptyState>
        </div>
      ) : (
        <>
          <div className="adm-table-wrap" aria-busy={list.status === "loading"}>
            <table className="adm-table adm-table-cards">
              <thead>
                <tr>
                  <th>{manualTransfer?"예매자":"주문번호"}</th>
                  <th>상태</th>
                  {!manualTransfer&&<><th>예매자</th><th>연락처</th></>}
                  <th>회차</th>
                  {manualTransfer&&<th>좌석</th>}
                  <th className="num">주문 금액</th>
                  <th>주문 시각</th>
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((o) => (
                  <tr key={o.id} className="adm-row-link" onClick={() => router.push(withFrom(`/admin/orders/${o.id}`, `/admin/orders${window.location.search}`))}>
                    <td className="adm-card-title">
                      <Link className={manualTransfer?"adm-work-name":"adm-link mono"} href={`/admin/orders/${o.id}`} onClick={(e) => { e.preventDefault(); e.stopPropagation(); router.push(withFrom(`/admin/orders/${o.id}`, `/admin/orders${window.location.search}`)); }}>
                        {manualTransfer?o.customerName??"예매자 정보 없음":o.orderNumber}
                      </Link>
                      {manualTransfer&&<div className="adm-order-list-sub"><span>{o.contactUnmasked?o.customerPhone??"—":o.customerPhone?`끝자리 ${o.customerPhone.slice(-4)}`:"—"}</span></div>}
                      <span className="adm-only-mobile">
                        {o.paymentMode==="MANUAL_TRANSFER"?<Badge tone={manualStatus(o).tone}>{manualStatus(o).label}</Badge>:<StatusBadge map={ORDER_STATUS} value={o.status} />}
                      </span>
                    </td>
                    <td data-label="상태" className="adm-hide-mobile">
                      {o.paymentMode==="MANUAL_TRANSFER"?<Badge tone={manualStatus(o).tone}>{manualStatus(o).label}</Badge>:<StatusBadge map={ORDER_STATUS} value={o.status} />}
                    </td>
                    {!manualTransfer&&<><td data-label="예매자">{o.customerName ?? <span className="muted">—</span>}</td>
                    <td data-label="연락처" className="mono">
                      {o.customerPhone ? (o.contactUnmasked?o.customerPhone:`끝자리 ${o.customerPhone.slice(-4)}`) : <span className="muted">—</span>}
                    </td></>}
                    <td data-label="회차">{sessionLabel(o.sessionId) ?? <span className="muted">확인 중</span>}</td>
                    {manualTransfer&&<td data-label="좌석">{o.seatLabels?.length?<div className="adm-list-seats"><b>{o.seatLabels.length}매</b><div className="muted">{o.seatLabels.join(", ")}</div></div>:"—"}</td>}
                    <td data-label="금액" className="num">
                      {formatWon(o.totalAmount)}
                    </td>
                    <td data-label="주문" className="time">
                      {formatDateTime(o.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination offset={offset} limit={list.data.limit} count={list.data.items.length} hasMore={list.data.hasMore} onChange={(o) => q.set({ offset: o || null }, false)} />
        </>
      )}
    </>
  );
}
