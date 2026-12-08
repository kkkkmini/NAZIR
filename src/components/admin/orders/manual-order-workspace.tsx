"use client";
import {useState} from "react";
import type {OrderDetail} from "../api/types";
import {formatWon,formatDateTime,sumAmounts} from "../model/format";
import {HOLD_STATUS,TICKET_STATUS,ORDER_STATUS,LOG_SOURCE,labelOf,textOf} from "../model/labels";
import {Badge,StatusBadge} from "../ui/primitives";
import Link from "../ui/link";
import {PiiValue} from "./pii-reveal";
import {QuickTabs} from "./search-ui";
import {ManualTransferPanel} from "./manual-transfer-panel";
import {ManualRefundPanel} from "./manual-refund-panel";
import {initialManualTab,manualGuide,manualStatus,MANUAL_DETAIL_TABS,type ManualDetailTab} from "../model/manual-order-ux";

export function ManualOrderWorkspace({order:o,sessionLabel,showTitle,from,focusRefund,onChanged,refreshKey}:{order:OrderDetail;sessionLabel:string;showTitle:string;from:string;focusRefund:string|null;onChanged:()=>void;refreshKey:number|null}){
 const [tab,setTab]=useState<ManualDetailTab>(()=>initialManualTab(o,from,focusRefund));
 const [visited,setVisited]=useState<ManualDetailTab[]>(()=>[initialManualTab(o,from,focusRefund)]);
 function select(t:ManualDetailTab){setTab(t);setVisited(v=>v.includes(t)?v:[...v,t]);}
 const guide=manualGuide(o),status=manualStatus(o),payments=o.payments.filter(p=>p.status==="SUCCEEDED"&&p.provider==="MANUAL_TRANSFER"&&p.role==="PRIMARY");
 const paid=sumAmounts(payments.map(p=>p.approvedAmount)),refunded=sumAmounts(payments.map(p=>p.refundedAmount));
 const net=paid!==null&&refunded!==null?(BigInt(paid)-BigInt(refunded)).toString():null;
 const valid=o.items.filter(i=>i.ticketStatus==="ISSUED"||i.ticketStatus==="USED").length;
 return <div className="adm-manual-order">
 <section className="adm-panel adm-manual-overview"><div className="adm-panel-body">
 <div className="adm-manual-overview-head"><div><p className="muted">{showTitle}</p><h2>{sessionLabel}</h2></div><Badge tone={status.tone}>{status.label}</Badge></div>
 <div className="adm-manual-facts">{[{label:"주문 금액",value:formatWon(o.totalAmount)},{label:"확정 입금액",value:formatWon(paid)},{label:"티켓 환불액",value:formatWon(refunded)},{label:"티켓 순결제액",value:formatWon(net)}].map(x=><div key={x.label}><span>{x.label}</span><strong>{x.value}</strong></div>)}</div>
 <p className="muted">미연결 입금 및 예외 반환은 위 티켓 금액에 포함되지 않습니다.</p>
 </div></section>
 <div className="adm-manual-layout">
 <main className="adm-manual-main">
 <div className="adm-panel adm-manual-guide"><div className="adm-panel-body"><span className="muted">현재 할 일</span><h2>{guide.title}</h2><p>{guide.text}</p></div></div>
 <div className="adm-finder"><div className="adm-finder-bar"><QuickTabs tabs={MANUAL_DETAIL_TABS.map(t=>({...t}))} value={tab} onChange={select} label="주문 업무"/></div></div>
 {visited.includes("receipt")&&<div hidden={tab!=="receipt"}><ManualTransferPanel orderId={o.id} onChanged={onChanged} refreshKey={refreshKey}/></div>}
 {visited.includes("refund")&&<div hidden={tab!=="refund"}><ManualRefundPanel orderId={o.id} onChanged={onChanged} refreshKey={refreshKey}/></div>}
 {visited.includes("history")&&<div hidden={tab!=="history"}><section className="adm-panel"><div className="adm-panel-head"><h2>주문 상태 변경 이력</h2><span className="adm-spacer"/><Link href="/admin/audit" className="adm-link">전체 작업 기록</Link></div><div className="adm-panel-body">{o.logs.length?<ol className="adm-timeline">{[...o.logs].reverse().map(l=><li key={l.id}>{l.fromStatus?labelOf(ORDER_STATUS,l.fromStatus).label+" → ":""}<strong>{labelOf(ORDER_STATUS,l.toStatus).label}</strong><span className="muted"> · {textOf(LOG_SOURCE,l.source)}</span><time>{formatDateTime(l.createdAt,true)}</time></li>)}</ol>:<p>기록이 없습니다.</p>}<p className="muted">입금 예외 및 고객 요청 기록은 입금·취소 탭, 환불 진행 내역은 티켓 환불 탭에서 확인합니다.</p></div></section></div>}
 </main>
 <aside className="adm-manual-context">
 <section className="adm-panel"><div className="adm-panel-head"><h2>예매자 정보</h2></div><div className="adm-panel-body"><dl className="adm-dl"><dt>예매자</dt><dd>{o.contactUnmasked?o.customerName??"—":<PiiValue orderId={o.id} field="customerName" masked={o.customerName}/>}</dd><dt>연락처</dt><dd>{o.contactUnmasked?o.customerPhone??"—":<PiiValue orderId={o.id} field="customerPhone" masked={o.customerPhone}/>}</dd><dt>주문 시각</dt><dd>{formatDateTime(o.createdAt,true)}</dd><dt>발권 확정</dt><dd>{formatDateTime(o.paidAt,true)}</dd></dl></div></section>
 <section className="adm-panel"><div className="adm-panel-head"><h2>좌석·티켓</h2><span className="muted">{valid}/{o.items.length}매</span><span className="adm-spacer"/><Link className="adm-link" href={`/admin/seats?session=${o.sessionId}&order=${o.id}`}>배치도</Link></div><div className="adm-panel-body adm-manual-seat-list">{o.items.map(i=><article key={i.id}><div><strong>{i.seatLabel??"—"}</strong><span>{formatWon(i.price)}</span></div><div>{i.ticketStatus?<StatusBadge map={TICKET_STATUS} value={i.ticketStatus}/>:<Badge>미발권 · {textOf(HOLD_STATUS,i.holdStatus)}</Badge>}</div>{i.ticketNumber&&<small className="mono">{i.ticketNumber}</small>}</article>)}</div></section>
 <Link className="adm-link" href={`/admin/orders?sessionId=${o.sessionId}`}>같은 회차 예매 보기</Link>
 </aside></div></div>;
}
