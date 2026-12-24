"use client";
import { DISCOUNT_INFO } from "@/shared/launch-discounts";

import {useState} from "react";
import type {OrderDetail} from "../api/types";
import {formatWon,formatDateTime,sumAmounts} from "../model/format";
import {HOLD_STATUS,TICKET_STATUS,ORDER_STATUS,LOG_SOURCE,labelOf,textOf} from "../model/labels";
import {Badge,StatusBadge} from "../ui/primitives";
import Link from "../ui/link";
import {HoldCountdown} from "../ui/hold-countdown";
import {ManualTransferPanel} from "./manual-transfer-panel";
import {ManualRefundPanel} from "./manual-refund-panel";
import {manualStatus} from "../model/manual-order-ux";
import {useAdminSession} from "../shell/session";

export function ManualOrderWorkspace({order:o,sessionLabel,showTitle,onChanged,refreshKey,openReceipt=false}:{order:OrderDetail;sessionLabel:string;showTitle:string;from:string;focusRefund:string|null;onChanged:()=>void;refreshKey:number|null;openReceipt?:boolean}){
 const {me}=useAdminSession();
 const [menu,setMenu]=useState(false),[historyOpen,setHistoryOpen]=useState(false);
 const [exceptionOpen,setExceptionOpen]=useState(openReceipt),[intakeOpen,setIntakeOpen]=useState(false),[prepareOpen,setPrepareOpen]=useState(false);
 const [payer,setPayer]=useState<string|null>(null);
 const [contact,setContact]=useState<{name:string|null;phone:string|null}|null>(null);
 const [rejectUnfundedAvailable,setRejectUnfundedAvailable]=useState(false),[rejectUnfundedOpen,setRejectUnfundedOpen]=useState(false);
 const status=manualStatus(o),payments=o.payments.filter(p=>p.status==="SUCCEEDED"&&p.provider==="MANUAL_TRANSFER"&&p.role==="PRIMARY");
 const paid=sumAmounts(payments.map(p=>p.approvedAmount)),refunded=sumAmounts(payments.map(p=>p.refundedAmount));
 const refunds=o.refunds.filter(r=>r.provider==="MANUAL_TRANSFER"&&r.refundType==="SEAT");
 const activeRefunds=refunds.filter(r=>r.status==="REQUESTED"||r.status==="VERIFYING");
 const pendingRefund=sumAmounts(activeRefunds.map(r=>r.totalAmount));
 const pending=o.status==="PENDING",canOperate=me.role==="SUPER_ADMIN";
 const deadline=status.label==="입금 대기"?o.depositDueAt:status.label==="입금 완료 요청 대기"?o.holdExpiresAt:null;
 const valid=o.items.filter(i=>i.ticketStatus==="ISSUED"||i.ticketStatus==="USED").length;
 const voidCount=o.items.filter(i=>i.ticketStatus==="VOID").length;
 const canMove=o.status==="PAID"&&o.items.some(i=>i.ticketStatus==="ISSUED");
 const canRegister=canOperate&&canMove;
 const seatHref=`/admin/seats?session=${o.sessionId}&order=${o.id}`;
 const refundPanel=(o.status==="PAID"||o.status==="REFUNDED"||refunds.length>0)&&<ManualRefundPanel orderId={o.id} customer={o.customerName} sessionLabel={sessionLabel} onChanged={onChanged} refreshKey={refreshKey} prepareOpen={prepareOpen} setPrepareOpen={setPrepareOpen}/>;
 const events=[
 ...o.logs.map(l=>({id:"log:"+l.id,at:l.createdAt,label:l.fromStatus?labelOf(ORDER_STATUS,l.fromStatus).label+" → "+labelOf(ORDER_STATUS,l.toStatus).label:labelOf(ORDER_STATUS,l.toStatus).label,source:textOf(LOG_SOURCE,l.source)})),
 ...(o.depositReportedAt?[{id:"deposit-received",at:o.depositReportedAt,label:"입금 완료 요청 접수",source:"고객"}]:[]),
 ...refunds.flatMap(r=>[{id:"refund:"+r.id,at:r.createdAt,label:"환불 요청 접수 · "+formatWon(r.totalAmount),source:"" },...(r.completedAt?[{id:"refund-complete:"+r.id,at:r.completedAt,label:"환불 완료 · "+formatWon(r.totalAmount),source:""}]:[])])
 ].sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)||a.id.localeCompare(b.id));
 return <>{refundPanel}<div className="adm-order-document">
  <div className="adm-order-document-tools">
   <span>{voidCount>0&&valid>0?`부분 취소 · 유효 티켓 ${valid}매`:"예매 정보"}</span>
   {canOperate&&canRegister&&<button type="button" className="adm-order-more-trigger" aria-haspopup="dialog" onClick={()=>setPrepareOpen(true)}>예매 취소</button>}
   {canOperate&&pending&&<div className="adm-order-more" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setMenu(false);}} onKeyDown={e=>{if(e.key==="Escape")setMenu(false);}}>
    <button type="button" className="adm-order-more-trigger" aria-label="예매 업무 더보기" aria-expanded={menu} onClick={()=>setMenu(v=>!v)}>더보기 <span aria-hidden="true">⌄</span></button>
    {menu&&<div className="adm-order-menu" aria-label="추가 예매 업무">
      {pending&&<button type="button" onClick={()=>{setMenu(false);setIntakeOpen(true);}}>고객 취소 요청 접수</button>}
      {pending&&rejectUnfundedAvailable&&<button type="button" onClick={()=>{setMenu(false);setRejectUnfundedOpen(true);}}>미입금 확인 및 취소</button>}
    </div>}
   </div>}
  </div>
  <div className="adm-order-split"><div className="adm-order-main"><section className="adm-order-identity" aria-label="예매자 및 공연 정보">   <div className="adm-order-person-show">
    <div><h2>예매자</h2><div className="adm-order-person">{o.contactUnmasked?o.customerName??"—":contact?.name??o.customerName??"—"}</div><div className="adm-order-contact">{o.contactUnmasked?o.customerPhone??"—":contact?.phone??o.customerPhone??"—"}</div></div>
    <div><h2>공연 정보</h2><b className="adm-order-show">{showTitle}</b><p>{sessionLabel}</p></div>
   </div>
</section>  <section className="adm-order-section" aria-label="예매 좌석 및 티켓">
   <div className="adm-order-section-head"><h2>예매 좌석 <span>{o.items.length}매</span>{voidCount>0&&<small> · 유효 {valid}매</small>}</h2><Link className="adm-order-text-action" href={seatHref}>{"좌석 배치도"} <span aria-hidden="true">›</span></Link></div>
   <div className="adm-order-table-wrap"><table className="adm-order-table"><thead><tr><th>좌석</th><th>금액</th><th>티켓 상태</th><th>티켓 번호</th></tr></thead><tbody>{o.items.map(i=>{const refund=refunds.find(r=>["REQUESTED","VERIFYING","COMPLETED"].includes(r.status)&&r.orderItemIds?.includes(i.id));return <tr key={i.id}><td><strong>{i.seatLabel??"—"}</strong></td><td>{formatWon(i.price)}</td><td>{refund&&i.ticketStatus==="VOID"?<Badge tone={refund.status==="COMPLETED"?"gray":"amber"}>{refund.status==="COMPLETED"?"환불 완료":refund.status==="VERIFYING"?"송금 중":"환불 대기"}</Badge>:i.ticketStatus?<StatusBadge map={TICKET_STATUS} value={i.ticketStatus}/>:<Badge>{o.status==="EXPIRED"?"확보 종료":o.status==="CANCELED"?"취소":i.holdStatus==="ACTIVE"||i.holdStatus==="CONFIRMING"?"임시 확보":textOf(HOLD_STATUS,i.holdStatus)}</Badge>}</td><td className="mono">{i.ticketNumber??"—"}</td></tr>})}</tbody></table></div>
  </section>
  <section className="adm-order-section" aria-label="처리 이력">
   <div className="adm-order-section-head"><h2>처리 이력</h2><Link href="/admin/audit" className="adm-order-text-action">전체 작업 기록 <span aria-hidden="true">›</span></Link></div>
   {events.length>0?<ol className="adm-order-events">{events.slice(0,historyOpen?events.length:5).map(e=><li key={e.id}><time dateTime={e.at}>{formatDateTime(e.at,true)}</time><span>{e.label}</span><small>{e.source}</small></li>)}</ol>:<p className="muted">기록이 없습니다.</p>}{events.length>5&&<button type="button" className="adm-history-toggle" aria-expanded={historyOpen} onClick={()=>setHistoryOpen(v=>!v)}>{historyOpen?"접기":"이전 기록 "+(events.length-5)+"건 더보기"} {historyOpen?"⌃":"⌄"}</button>}
  </section>
</div><aside className="adm-order-finance" aria-label="결제 및 처리 업무"><h2 className="adm-order-finance-title">결제 정보</h2>   <div className="adm-order-finance-facts">
    <div><h2>{pending?"입금 예정 금액":"예매 금액"}</h2><strong className="adm-order-total">{formatWon(o.totalAmount)}</strong>{o.discountKind && o.discountKind!=="NONE" && <div className="mt-2 text-sm"><b>{o.discountKind==="EARLY_BIRD"?"얼리버드 할인":o.discountKind==="GROUP"?"다인 할인":DISCOUNT_INFO[o.discountKind].label}</b> · −{formatWon(String(o.items.length*40000-Number(o.totalAmount)))}{o.discountKind!=="EARLY_BIRD"&&o.discountKind!=="GROUP"&&<p>현장 증빙: {DISCOUNT_INFO[o.discountKind].evidence}</p>}</div>}</div>
    <dl className="adm-order-ledger">
      <dt>입금자</dt><dd>{payer??"—"}</dd>
      <dt>입금 확인액</dt><dd>{formatWon(paid)}</dd>
      {Number(refunded)>0&&<><dt>환불 완료액</dt><dd>{formatWon(refunded)}</dd></>}
      {activeRefunds.length>0&&<><dt>환불 예정액</dt><dd>{formatWon(pendingRefund)}</dd></>}
      <dt>결제 방식</dt><dd>계좌이체</dd>
    </dl>{paid!==null&&refunded!==null&&pendingRefund!==null&&(Number(refunded)>0||Number(pendingRefund)>0)&&<div className="adm-refund-balance"><div><span>현재 결제 잔액</span><strong>{formatWon(String(BigInt(paid)-BigInt(refunded)))}</strong></div>{Number(pendingRefund)>0&&<small>환불 완료 후 {formatWon(String(BigInt(paid)-BigInt(refunded)-BigInt(pendingRefund)))}</small>}</div>}
   </div>
  {pending&&!o.depositReportedAt&&deadline&&o.serverNow&&<div className="adm-order-workline"><div><b>{status.label==="입금 대기"?"입금 기한까지":"입금 완료 요청 기한까지"}</b><small>{formatDateTime(deadline,true)}</small></div><HoldCountdown key={o.id+":"+deadline} expiresAt={deadline} serverNow={o.serverNow} onExpired={onChanged}/></div>}
  <ManualTransferPanel orderId={o.id} sessionId={o.sessionId} sessionLabel={sessionLabel} seatLabel={o.items.length+"매 · "+o.items.map(i=>i.seatLabel??"—").join(", ")} onChanged={onChanged} refreshKey={refreshKey} exceptionOpen={exceptionOpen} setExceptionOpen={setExceptionOpen} intakeOpen={intakeOpen} setIntakeOpen={setIntakeOpen} onPayer={setPayer} onContact={setContact} rejectUnfundedOpen={rejectUnfundedOpen} setRejectUnfundedOpen={setRejectUnfundedOpen} onRejectUnfundedAvailable={setRejectUnfundedAvailable} approvedAmount={paid} approvedAt={payments[0]?.approvedAt??null}/>
</aside></div>
 </div></>;
}
