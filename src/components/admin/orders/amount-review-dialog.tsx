"use client";
import {useRef,useState} from "react";
import {Modal,ConfirmDialog} from "../ui/primitives";
import {adminClient} from "../api/client";

export type AmountReview={id:string;amountWon:string;returnedWon:string;returnPendingWon:string;revision:number;recordedAt:string};
const won=(amount:number)=>amount.toLocaleString("ko-KR")+"원";
type SaveInput={orderId:string;expectedId:string|null;action:"record"|"correct";amountWon:number};
export function AmountReviewDialog({orderId,customer,orderNumber,expected,approved,active,review,onClose,onDone,save}:{orderId:string;customer?:string|null;orderNumber:string;expected:number;approved:number;active:boolean;review:AmountReview|null;onClose:()=>void;onDone:(result:AmountReview)=>void;save?:(body:SaveInput)=>Promise<AmountReview>}){
 const initial=review?Number(review.amountWon):approved;
 const [amount,setAmount]=useState(initial>0||review?String(initial):""),[verified,setVerified]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const lock=useRef(false);
 const received=Number(amount),returned=Number(review?.returnedWon??0),target=active?expected:approved;
 const valid=amount!==""&&Number.isSafeInteger(received)&&received>=returned+approved;
 const difference=target-(received-returned);
 async function submit(){if(lock.current||!verified||!valid)return;lock.current=true;setBusy(true);setError("");try{const body:SaveInput={orderId,expectedId:review?.id??null,action:received<initial?"correct":"record",amountWon:received};const result=save?await save(body):await adminClient().request<AmountReview>("/admin/manual-transfer/amount-review",{method:"POST",body});onDone(result);}catch(e){setError(e instanceof Error?e.message:"입금 기록을 저장하지 못했습니다.");}finally{lock.current=false;setBusy(false);}}
 return <Modal title={review?"입금액 갱신":"입금 내역 불일치"} description="은행에서 확인한 이 예매의 실제 입금액을 입력해 주세요." busy={busy} onClose={onClose} footer={<div className="adm-pay-footer"><button className="adm-btn" type="button" data-close disabled={busy} onClick={onClose}>취소</button><button className="adm-btn adm-btn-primary" form="amount-review-form" type="submit" disabled={!valid||!verified||busy}>{busy?"저장 중…":"입금 내역 저장"}</button></div>}>
 <form id="amount-review-form" className="adm-pay-review adm-pay-exception" onSubmit={e=>{e.preventDefault();void submit();}}>
 <div className="adm-pay-context"><b>{customer??"—"}</b><span>{orderNumber}</span></div>
 <section className="adm-pay-exception-money"><div className="adm-pay-expected"><span>예매 금액</span><b>{won(expected)}</b></div>{!active&&<div className="adm-pay-expected"><span>결제 승인액</span><b>{won(approved)}</b></div>}{returned>0&&<div className="adm-pay-expected"><span>이미 반환한 금액</span><b>{won(returned)}</b></div>}
 <label htmlFor="amount-review-amount">{review?"실제 누적 입금액":"실제 입금액"}</label><div className="adm-pay-amount-field"><input id="amount-review-amount" className="adm-input" type="text" inputMode="numeric" autoComplete="off" required value={amount?received.toLocaleString("ko-KR"):""} disabled={busy} onChange={e=>{setAmount(e.target.value.replace(/[^0-9]/g,"").slice(0,15));setVerified(false);}} placeholder="0"/><span>원</span></div>
 {review&&<p className="adm-pay-neutral">추가 입금분을 포함한 전체 입금액을 입력하세요. 기존 기록 {won(initial)}</p>}
 {valid?<div className="adm-pay-difference" data-tone={difference===0?"match":"mismatch"}><span>{difference>0?"부족 금액":difference<0?active?"초과 금액":"반환할 금액":"금액 일치"}</span><b>{won(Math.abs(difference))}</b></div>:<p className="adm-pay-neutral">{amount!==""&&received<returned+approved?"승인·반환 금액보다 작게 입력할 수 없습니다.":"입금액을 입력하면 차액이 표시됩니다."}</p>}</section>
 {valid&&received<initial&&<p className="adm-pay-neutral">기존 금액의 오입력을 정정합니다. 실제 송금·반환은 처리하지 않습니다.</p>}
 <label className="adm-pay-check" data-checked={verified}><input type="checkbox" disabled={busy} checked={verified} onChange={e=>setVerified(e.target.checked)}/><span><b>실제 입금 내역을 확인했습니다.</b><small>이 예매에 해당하는 전체 입금액이며 중복 거래를 포함하지 않았습니다.</small></span></label>
 {error&&<p role="alert" className="adm-pay-error">{error}</p>}
 </form></Modal>;
}
export function AmountReturnAction({orderId,review,amount,onDone}:{orderId:string;review:AmountReview;amount:number;onDone:()=>void}){
 const [open,setOpen]=useState(false),[checked,setChecked]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState<unknown>(null);const lock=useRef(false);
 const verifying=Number(review.returnPendingWon)>0;
 const value=verifying?Number(review.returnPendingWon):amount;
 async function submit(){if(lock.current||!checked)return;lock.current=true;setBusy(true);setError(null);try{await adminClient().request("/admin/manual-transfer/amount-review",{method:"POST",body:{orderId,expectedId:review.id,action:verifying?"verify_return":"claim_return"}});setOpen(false);setChecked(false);onDone();}catch(e){setError(e);}finally{lock.current=false;setBusy(false);}}
 return <><button type="button" className="adm-btn" onClick={()=>{setChecked(false);setError(null);setOpen(true);}}>{verifying?"반환 완료 확인":"반환 처리"}</button>{open&&<ConfirmDialog title={verifying?"반환 완료 확인":"반환 업무 시작"} description={verifying?"은행 앱에서 실제 송금 완료를 확인해 주세요. 다시 송금하지 마세요.":"반환 업무를 먼저 기록한 후 은행 앱에서 직접 송금합니다. 이미 송금했다면 다시 송금하지 마세요."} confirmLabel={verifying?"반환 완료 기록":"반환 업무 시작"} busy={busy} error={error} confirmDisabled={!checked} onClose={()=>setOpen(false)} onConfirm={()=>void submit()}><div className="adm-pay-review"><section className="adm-pay-amount"><div><span>반환 금액</span><strong>{won(value)}</strong></div></section><label className="adm-pay-check" data-checked={checked}><input type="checkbox" disabled={busy} checked={checked} onChange={e=>setChecked(e.target.checked)}/><span><b>{verifying?"실제 반환 송금을 확인했습니다.":"반환 대상과 금액을 확인했습니다."}</b><small>{verifying?"동일 거래를 중복 송금하지 않았습니다.":"이 버튼은 송금하지 않고 반환 업무만 기록합니다."}</small></span></label></div></ConfirmDialog>}</>;
}
