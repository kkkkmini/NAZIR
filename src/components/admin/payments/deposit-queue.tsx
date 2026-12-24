"use client";
import {useEffect,useRef,useState} from "react";
import Link,{useAdminRouter} from "../ui/link";
import {useSessionDirectory} from "../ui/sessions";
import {HoldCountdown} from "../ui/hold-countdown";
import {useQueryState,oneOf,parseOffset} from "../ui/query-state";
import {withFrom} from "../model/back";
import {useAdminSession} from "../shell/session";
import {ManualRefundPanel} from "../orders/manual-refund-panel";
import {QuickReceiptApproval} from "../orders/quick-receipt-approval";
import {adminClient} from "../api/client";
import {Badge,PageHeader,ErrorState,EmptyState,LoadingRows,Pagination,RefreshButton,freshLabel} from "../ui/primitives";
import {formatWon,formatSessionShort} from "../model/format";

import {useAsync} from "../ui/hooks";
type Row={id:string;status:string;order_number:string;total_amount:string;customerName:string|null;customerPhone:string|null;depositSenderName:string|null;deposit_due_at:string;hold_expires_at:string;deposit_reported_at:string|null;server_now:string;seat_count:number;seat_labels?:string[];show_session_id:string;starts_at:string;phase:string;review_count:number;unresolved_count:number;refund_count:number;refund_requested:number;refund_verifying:number;refund_amount:string;refund_seat_labels?:string[];request_count:number;completed_at:string|null};
type Counts={reported:number;due:number;unresolved:number;refunds:number;pending:number;requests:number;completed:number};
const VIEWS=[["reported","입금 확인"],["refunds","환불 진행"],["unresolved","입금 예외"],["completed","오늘 처리 내역"],["due","만료 대상"],["pending","전체 입금 대기"],["exceptions","전체 예외 기록"],["requests","고객 요청 기록"]] as const;
type View=typeof VIEWS[number][0];
function phase(r:Row):{label:string;tone:"amber"|"blue"|"gray"|"green"|"purple"}{
 if(r.status==="PAID")return {label:"예매 확정",tone:"green"};
 if(r.status==="REFUNDED")return {label:"전액 환불",tone:"purple"};
 if(r.status==="CANCELED")return {label:"취소",tone:"gray"};
 if(r.status==="EXPIRED")return {label:"만료",tone:"gray"};
 if(r.phase==="REPORTED")return {label:"입금 확인 대기",tone:"amber"};
 if(r.phase==="RELEASE_DUE")return {label:"반환 대상",tone:"gray"};
 if(r.phase==="REPORT_ONLY")return {label:"완료 요청 대기",tone:"blue"};
 return {label:r.phase==="DEPOSIT_OPEN"?"입금 대기":"상태 확인",tone:"blue"};
}
export function DepositQueue(){
 const q=useQueryState(),view=oneOf(q.get("view"),VIEWS.map(v=>v[0]))??"reported",offset=parseOffset(q.get("offset"));
 const counts=useAsync(signal=>adminClient().request<Counts>("/admin/manual-transfer/work-counts",{signal}),[]);
 const {reload:reloadCounts}=counts;
 useEffect(()=>{const t=window.setInterval(()=>{if(document.visibilityState==="visible")reloadCounts();},10000);return()=>clearInterval(t);},[reloadCounts]);
 const shortcuts=[["reported","입금 확인"],["refunds","환불 대기·진행"],["unresolved","입금 예외"]] as const;
 
 return <><PageHeader title="입금·환불 업무"/>
 <div className="adm-work-tabs" aria-label="입금 및 환불 업무">{shortcuts.map(([key,label])=><button key={key} type="button" aria-current={view===key} onClick={()=>q.set({view:key,offset:null})}>{label} <span>{counts.status==="error"?"—":counts.data?.[key]??"…"}</span></button>)}</div>
 <div className="adm-work-toolbar"><select className="adm-select" aria-label="기타 업무 및 기록" value={shortcuts.some(([key])=>key===view)?"":view} onChange={e=>{if(e.target.value)q.set({view:e.target.value,offset:null});else q.set({view:"reported",offset:null});}}><option value="">기타 업무·기록</option>{VIEWS.slice(3).map(([key,label])=><option key={key} value={key}>{label}{key==="due"&&counts.data?.due?" · "+counts.data.due+"건":""}</option>)}</select>{counts.status==="error"&&<span className="muted">업무 건수 조회 실패</span>}</div>
 <DepositRows key={view+":"+offset} view={view} offset={offset} changeOffset={n=>q.set({offset:n||null},false)} onChanged={counts.reload}/></>;

}
function DepositRows({view,offset,changeOffset,onChanged}:{view:View;offset:number;changeOffset:(n:number)=>void;onChanged:()=>void}){
 const {can}=useAdminSession();
 const router=useAdminRouter(),dir=useSessionDirectory(),modalOpen=useRef(false);
 const [rows,setRows]=useState<Row[]>([]),[more,setMore]=useState(false),[error,setError]=useState<unknown>(null),[updated,setUpdated]=useState<number|null>(null),[revision,setRevision]=useState(0);
 useEffect(()=>{let alive=true,busy=false;const controller=new AbortController();async function load(){if(busy||modalOpen.current)return;busy=true;try{const q=await adminClient().request<{items:Row[];hasMore:boolean}>("/admin/manual-transfer/queue?limit=50&offset="+offset+"&view="+view,{signal:controller.signal});if(alive&&!modalOpen.current){setRows(q.items);setMore(q.hasMore);setError(null);setUpdated(Date.now());}}catch(e){if(alive&&!modalOpen.current){setRows([]);setMore(false);setError(e);}}finally{busy=false;}}
 const first=window.setTimeout(()=>void load(),0);const t=window.setInterval(()=>{if(document.visibilityState==="visible")void load();},5000);const onVisible=()=>{if(document.visibilityState==="visible")void load();};document.addEventListener("visibilitychange",onVisible);return()=>{alive=false;controller.abort();clearTimeout(first);clearInterval(t);document.removeEventListener("visibilitychange",onVisible);};},[offset,view,revision]);
 const href=(id:string)=>withFrom("/admin/orders/"+encodeURIComponent(id),"/admin/deposits?view="+view+(offset?"&offset="+offset:""));
 return <><div className="adm-work-toolbar"><span className="muted">{updated?freshLabel(updated):"조회 중"} · 5초 자동 갱신</span><RefreshButton onClick={()=>{setRevision(v=>v+1);onChanged();}}/></div>
 {error?<ErrorState error={error} onRetry={()=>setRevision(v=>v+1)}/>:!updated?<LoadingRows cols={6}/>:rows.length===0?<div className="adm-table-wrap"><EmptyState title="이 목록에 해당하는 주문이 없습니다"/></div>: <div className="adm-work-table-wrap"><table className="adm-work-table"><thead><tr><th>예매자</th><th>공연 회차</th><th>좌석</th><th>{view==="reported"?"입금 요청":"상태"}</th><th className="num">{view==="refunds"?"환불 금액":"금액"}</th><th aria-label="처리"/></tr></thead><tbody>{rows.map(r=>{const st=phase(r),session=dir.byId.get(r.show_session_id),seatLabel=r.seat_count+"매"+(r.seat_labels?.length?" · "+r.seat_labels.join(", "):""),sessionLabel=session?session.index+"회차 · "+session.short:formatSessionShort(r.starts_at);const age=r.deposit_reported_at?Math.max(0,Math.floor((Date.parse(r.server_now)-Date.parse(r.deposit_reported_at))/60000)):null;const canApprove=view==="reported"&&r.review_count===0&&r.request_count===0;return <tr key={r.id} onClick={()=>router.push(href(r.id))}><td><Link href={href(r.id)} className="adm-work-name" onClick={e=>e.stopPropagation()}>{r.customerName??"예매자 정보 없음"}</Link>{r.depositSenderName&&r.depositSenderName!==r.customerName&&<small>입금자 {r.depositSenderName}</small>}</td><td><b>{session?session.index+"회차":"회차 확인 중"}</b><small>{formatSessionShort(r.starts_at)}</small></td><td><b>{view==="refunds"?(r.refund_seat_labels?.length??0):r.seat_count}매</b>{(view==="refunds"?r.refund_seat_labels:r.seat_labels)?.length?<small>{(view==="refunds"?r.refund_seat_labels:r.seat_labels)?.join(", ")}</small>:null}</td><td>{view==="reported"?<span className="muted">{age===null?"—":age<1?"방금 전":age<60?age+"분 전":age<1440?Math.floor(age/60)+"시간 전":Math.floor(age/1440)+"일 전"}</span>:<><Badge tone={view==="refunds"||view==="unresolved"?"amber":st.tone}>{view==="refunds"?(r.refund_requested?"환불 대기":"송금 확인 필요"):view==="unresolved"?"예외 "+r.unresolved_count+"건":st.label}</Badge>{view==="pending"&&r.phase==="DEPOSIT_OPEN"&&<small><HoldCountdown key={r.id+":"+r.deposit_due_at} expiresAt={r.deposit_due_at} serverNow={r.server_now} onExpired={()=>setRevision(n=>n+1)}/></small>}</>}</td><td className="num"><strong>{formatWon(view==="refunds"?r.refund_amount:r.total_amount)}</strong></td><td onClick={e=>e.stopPropagation()}>{canApprove?<QuickReceiptApproval compact orderId={r.id} amount={r.total_amount} payer={r.depositSenderName} deadline={r.deposit_due_at} customer={r.customerName} sessionLabel={sessionLabel} seatLabel={seatLabel} sessionId={r.show_session_id} onOpenChange={v=>{modalOpen.current=v;}} onException={()=>router.push(href(r.id)+"&receipt=exception")} onDone={()=>{setRevision(n=>n+1);onChanged();}}/>:view==="refunds"&&can("REFUND_RECORD")?<ManualRefundPanel compact orderId={r.id} customer={r.customerName} sessionLabel={sessionLabel} prepareOpen={false} setPrepareOpen={()=>{}} onOpenChange={v=>{modalOpen.current=v;}} onChanged={()=>{setRevision(n=>n+1);onChanged();}}/>:<Link className="adm-work-action" href={href(r.id)}>{view==="unresolved"?"내역 확인":"상세 보기"} →</Link>}</td></tr>;})}</tbody></table></div>}
 {updated&&!error&&<Pagination offset={offset} limit={50} count={rows.length} hasMore={more} onChange={changeOffset}/>}</>;
}
