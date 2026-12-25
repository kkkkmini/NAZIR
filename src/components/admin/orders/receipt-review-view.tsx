"use client";
import {useState} from "react";
import {Modal,Callout} from "../ui/primitives";
import {formatWon,formatDateTime} from "../model/format";

export type ReceiptFacts={amount:string;payer:string|null;customer?:string|null;sessionLabel?:string;seatLabel?:string;deadline:string};
export type ReceiptRate={sold:number;open:number};

function Facts({data,deadline=false}:{data:ReceiptFacts;deadline?:boolean}){
 return <dl className="adm-pay-facts"><dt>예매자</dt><dd>{data.customer??"—"}</dd>{data.sessionLabel&&<><dt>공연 회차</dt><dd>{data.sessionLabel}</dd></>}{data.seatLabel&&<><dt>예매 좌석</dt><dd>{data.seatLabel}</dd></>}{deadline&&<><dt>입금 기한</dt><dd>{formatDateTime(data.deadline,true)}</dd></>}</dl>;
}

export function ReceiptConfirmView({data,busy=false,error,onClose,onConfirm,onException}:{data:ReceiptFacts;busy?:boolean;error?:unknown;onClose:()=>void;onConfirm:()=>void;onException?:()=>void}){
 const [verified,setVerified]=useState(false);
 return <Modal title="입금 확인" description="은행 계좌의 입금 내역과 대조해 주세요." busy={busy} onClose={onClose} footer={<div className="adm-pay-footer"><button type="button" className="adm-btn" data-close disabled={busy} onClick={onClose}>취소</button><button type="button" className="adm-btn adm-btn-primary" disabled={!verified||busy} onClick={onConfirm}>{busy?"확정 중…":"입금 확인 및 예매 확정"}</button></div>}>
 <div className="adm-pay-review">
 <section className="adm-pay-amount"><div><span>확인할 입금액</span><strong>{formatWon(data.amount)}</strong></div><div className="adm-pay-payer"><span>입금자명</span><b>{data.payer??"—"}</b></div></section>
 <Facts data={data} deadline/>
 <section className="adm-pay-check-section"><h3>확인 사항</h3><label className="adm-pay-check" data-checked={verified}><input type="checkbox" disabled={busy} checked={verified} onChange={e=>setVerified(e.target.checked)}/><span><b>실제 입금 내역을 확인했습니다.</b><small>입금자명·금액 일치, 기한 내 입금, 중복 처리 여부를 확인했습니다.</small></span></label>
 <div className="adm-pay-effect"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M4 6h16v4a2 2 0 0 0 0 4v4H4v-4a2 2 0 0 0 0-4z"/><path strokeDasharray="2 2" d="M15 6v12"/></svg><span><b>예매 확정 시 티켓이 발급됩니다.</b><small>고객은 내 예매에서 모바일 티켓을 확인할 수 있습니다.</small></span></div></section>
 {onException&&<button type="button" className="adm-pay-exception-link" disabled={busy} onClick={onException}><span>입금 내역이 일치하지 않나요?</span><b>불일치 처리 →</b></button>}
 {error!=null&&<Callout tone="red" title="처리하지 못했습니다.">{error instanceof Error?error.message:"다시 확인해 주세요."}</Callout>}
 </div></Modal>;
}

function ReceiptSalesMetric({title,rate}:{title:string;rate:ReceiptRate}){
 const percent=rate.open>0?rate.sold/rate.open*100:null;
 const fill=Math.max(0,Math.min(100,percent??0));
 return <div className="adm-pay-metric">
  <h4>{title}</h4>
  <strong className="adm-pay-metric-rate">{percent===null?"—":(Math.round(percent*10)/10).toFixed(1)+"%"}</strong>
  <div className="adm-pay-progress" aria-hidden="true"><span style={{width:fill+"%"}}/></div>
  <small className="adm-pay-metric-count"><b>{rate.sold.toLocaleString("ko-KR")}</b><span> / {rate.open.toLocaleString("ko-KR")}석</span></small>
 </div>;
}

export function ReceiptSalesRates({session,total}:{session:ReceiptRate;total:ReceiptRate}){
 return <section className="adm-pay-sales">
  <div className="adm-pay-sales-head"><h3>판매 현황</h3><span>판매 개방 좌석 기준</span></div>
  <div className="adm-pay-metrics">
   <ReceiptSalesMetric title="해당 회차 예매율" rate={session}/>
   <ReceiptSalesMetric title="전체 공연 예매율" rate={total}/>
  </div>
 </section>;
}

export function ReceiptSuccessView({data,title="예매가 확정되었습니다.",sms,sales,onClose,onNext}:{data:ReceiptFacts;title?:string;sms?:React.ReactNode;sales:React.ReactNode;onClose:()=>void;onNext:()=>void}){
 return <Modal title={title} onClose={onClose} footer={<div className="adm-pay-footer"><button className="adm-btn" type="button" data-close onClick={onClose}>닫기</button><button className="adm-btn adm-btn-primary" type="button" onClick={onNext}>다음 업무 처리 <span aria-hidden="true">→</span></button></div>}><div className="adm-pay-review adm-pay-success"><section className="adm-pay-amount"><div><span>결제 금액</span><strong>{formatWon(data.amount)}</strong></div><span className="adm-pay-status"><i/>예매 확정</span></section><Facts data={data}/>{sms}{sales}</div></Modal>;
}
