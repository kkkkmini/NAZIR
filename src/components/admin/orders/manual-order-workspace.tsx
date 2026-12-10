"use client";
import {useState} from "react";
import type {OrderDetail} from "../api/types";
import {formatWon,formatDateTime,sumAmounts} from "../model/format";
import {HOLD_STATUS,TICKET_STATUS,ORDER_STATUS,LOG_SOURCE,labelOf,textOf} from "../model/labels";
import {Badge,StatusBadge} from "../ui/primitives";
import Link from "../ui/link";
import {PiiValue} from "./pii-reveal";

import {HoldCountdown} from "../ui/hold-countdown";
import {ManualTransferPanel} from "./manual-transfer-panel";
import {ManualRefundPanel} from "./manual-refund-panel";
import {initialManualTab,manualStatus} from "../model/manual-order-ux";

export function ManualOrderWorkspace({order:o,sessionLabel,showTitle,from,focusRefund,onChanged,refreshKey}:{order:OrderDetail;sessionLabel:string;showTitle:string;from:string;focusRefund:string|null;onChanged:()=>void;refreshKey:number|null}){
 const [tab,setTab]=useState<"info"|"history">(()=>initialManualTab(o,from,focusRefund)==="history"?"history":"info");
 const status=manualStatus(o),payments=o.payments.filter(p=>p.status==="SUCCEEDED"&&p.provider==="MANUAL_TRANSFER"&&p.role==="PRIMARY");
 const paid=sumAmounts(payments.map(p=>p.approvedAmount)),refunded=sumAmounts(payments.map(p=>p.refundedAmount));

 const pending=o.status==="PENDING";
 const deadline=status.label==="입금 대기"?o.depositDueAt:status.label==="입금 완료 요청 대기"?o.holdExpiresAt:null;
 const valid=o.items.filter(i=>i.ticketStatus==="ISSUED"||i.ticketStatus==="USED").length;
 return <div className="adm-manual-order">
 <section className="adm-panel adm-simple-order"><div className="adm-panel-body">
 <div className="adm-simple-order-top"><div><p className="muted">{sessionLabel} · {showTitle}</p><h2>{o.contactUnmasked?o.customerName??"—":<PiiValue orderId={o.id} field="customerName" masked={o.customerName}/>}</h2><span>{o.contactUnmasked?o.customerPhone??"—":<PiiValue orderId={o.id} field="customerPhone" masked={o.customerPhone}/>}</span></div><div className="adm-simple-order-money"><Badge tone={status.tone}>{status.label}</Badge><strong>{formatWon(o.totalAmount)}</strong><small>{o.items.length}매 · {o.items.map(i=>i.seatLabel??"—").join(", ")}</small></div></div>
 {!pending&&<div className="adm-simple-order-settled"><span>확정 결제 {formatWon(paid)}</span>{refunded&&refunded!=="0"&&<span>환불 {formatWon(refunded)}</span>}<span>유효 티켓 {valid}매</span></div>}
 <div className="adm-simple-order-foot"><span className="muted">예매 {formatDateTime(o.createdAt,true)}</span><Link className="adm-link" href={`/admin/seats?session=${o.sessionId}&order=${o.id}`}>좌석 배치도</Link></div>
 </div></section>
 {pending&&!o.depositReportedAt&&deadline&&o.serverNow&&<div className="adm-manual-timer"><div><b>{status.label==="입금 대기"?"입금 기한까지":"입금 완료 요청 기한까지"}</b><small>{formatDateTime(deadline,true)}</small></div><HoldCountdown key={o.id+":"+deadline} expiresAt={deadline} serverNow={o.serverNow} onExpired={onChanged}/></div>}
 <div className="adm-simple-order-nav" aria-label="예매 업무"><button type="button" className="adm-btn" aria-pressed={tab==="info"} onClick={()=>setTab("info")}>예매 정보</button><button type="button" className="adm-btn" aria-pressed={tab==="history"} onClick={()=>setTab("history")}>처리 이력</button></div>
 <div className="adm-simple-order-body">
 <div hidden={tab!=="info"} className="adm-manual-order">
 <section className="adm-panel"><div className="adm-panel-head"><h2>공연 정보</h2></div><div className="adm-panel-body"><dl className="adm-approval-facts"><dt>공연</dt><dd>{showTitle}</dd><dt>공연 회차</dt><dd>{sessionLabel}</dd><dt>예매 좌석</dt><dd>{o.items.length}매 · {o.items.map(i=>i.seatLabel??"—").join(", ")}</dd></dl></div></section>
 <ManualTransferPanel sessionLabel={sessionLabel} seatLabel={o.items.length+"매 · "+o.items.map(i=>i.seatLabel??"—").join(", ")} orderId={o.id} onChanged={onChanged} refreshKey={refreshKey}/>
 {(o.status==="PAID"||o.status==="REFUNDED"||o.refunds.length>0)&&<ManualRefundPanel orderId={o.id} onChanged={onChanged} refreshKey={refreshKey}/>}
 </div>
 {tab==="history"&&<section className="adm-panel"><div className="adm-panel-head"><h2>주문 상태 변경 이력</h2><span className="adm-spacer"/><Link href="/admin/audit" className="adm-link">전체 작업 기록</Link></div><div className="adm-panel-body">{o.logs.length?<ol className="adm-timeline">{[...o.logs].reverse().map(l=><li key={l.id}>{l.fromStatus?labelOf(ORDER_STATUS,l.fromStatus).label+" → ":""}<strong>{labelOf(ORDER_STATUS,l.toStatus).label}</strong><span className="muted"> · {textOf(LOG_SOURCE,l.source)}</span><time>{formatDateTime(l.createdAt,true)}</time></li>)}</ol>:<p>기록이 없습니다.</p>}<p className="muted">입금 및 환불 업무 기록은 예매 정보에서도 확인할 수 있습니다.</p></div></section>}
 </div>
 <section hidden={tab!=="info"} className="adm-panel adm-simple-ticket"><div className="adm-panel-head"><h2>좌석·티켓 · {valid}/{o.items.length}매</h2></div><section><div className="adm-panel-body adm-manual-seat-list">{o.items.map(i=><article key={i.id}><div><strong>{i.seatLabel??"—"}</strong><span>{formatWon(i.price)}</span></div><div>{i.ticketStatus?<StatusBadge map={TICKET_STATUS} value={i.ticketStatus}/>:<Badge>미발권 · {textOf(HOLD_STATUS,i.holdStatus)}</Badge>}</div>{i.ticketNumber&&<small className="mono">{i.ticketNumber}</small>}</article>)}</div></section></section>
 </div>;
}
