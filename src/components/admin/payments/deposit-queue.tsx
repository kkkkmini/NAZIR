"use client";
import {useEffect,useState} from "react";
import Link from "../ui/link";
import {useQueryState,oneOf,parseOffset} from "../ui/query-state";
import {withFrom} from "../model/back";
import {QuickReceiptApproval} from "../orders/quick-receipt-approval";
import {adminClient} from "../api/client";
import {Badge,PageHeader,ErrorState,EmptyState,LoadingRows,Pagination,freshLabel} from "../ui/primitives";
import {formatWon,formatDateTime,formatSessionShort} from "../model/format";

import {useAsync} from "../ui/hooks";
type Row={id:string;status:string;order_number:string;total_amount:string;customerName:string|null;customerPhone:string|null;depositSenderName:string|null;deposit_due_at:string;hold_expires_at:string;deposit_reported_at:string|null;server_now:string;seat_count:number;starts_at:string;phase:string;review_count:number;unresolved_count:number;refund_count:number;refund_requested:number;refund_verifying:number;refund_amount:string;request_count:number;completed_at:string|null};
type Counts={reported:number;due:number;unresolved:number;refunds:number;pending:number;requests:number;completed:number};
const VIEWS=[["reported","입금 확인"],["refunds","환불 진행"],["unresolved","입금 예외"],["completed","오늘 처리 내역"],["due","만료 대상"],["pending","전체 입금 대기"],["exceptions","전체 예외 기록"],["requests","고객 요청 기록"]] as const;
type View=typeof VIEWS[number][0];
const GUIDES:Record<View,string>={reported:"은행 내역을 대조하고 정상 입금이면 예매를 확정합니다.",due:"보호 시간이 끝난 입금 완료 요청이 없는 주문입니다. 요청 여부를 서버에서 다시 확인합니다.",unresolved:"결제 연결 또는 반환이 확인되지 않은 입금 예외를 검토합니다.",refunds:"등록된 환불의 현재 단계에서 처리합니다.",pending:"아직 결제가 확정되지 않은 주문을 모두 확인합니다.",exceptions:"처리가 끝난 기록을 포함해 입금 예외를 조회합니다.",requests:"고객 접수 이력입니다. 요청 해결 여부를 뜻하지 않습니다.",completed:"오늘 입금 확인·환불·취소·만료 등 처리 기록이 있는 예매입니다. 추가 진행 업무가 있을 수 있습니다."};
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
 useEffect(()=>{const t=window.setInterval(()=>{if(document.visibilityState==="visible")counts.reload();},10000);return()=>clearInterval(t);},[counts.reload]);
 const shortcuts=[["reported","입금 확인 대기"],["refunds","환불 진행"],["unresolved","입금 예외"]] as const;
 const primary=shortcuts.some(([key])=>key===view);
 return <><PageHeader title="입금·환불 업무" description="지금 처리할 업무를 확인합니다." actions={<Link className="adm-btn" href="/admin/orders">예매 조회</Link>}/>
 <div className="adm-priority-work">{shortcuts.map(([key,label])=><button key={key} type="button" className="adm-priority-card" data-attention={!!counts.data?.[key]} aria-pressed={view===key} onClick={()=>q.set({view:key,offset:null})}><span>{label}</span><strong>{counts.status==="error"?"—":counts.data?.[key]??"…"}<small>건</small></strong><span>{view===key?"현재 목록":"업무 보기"}</span></button>)}</div>
 <div className="adm-work-toolbar"><button type="button" className="adm-btn adm-btn-sm" aria-pressed={view==="completed"} onClick={()=>q.set({view:"completed",offset:null})}>오늘 처리 내역 {counts.data?.completed??"—"}건</button>{!!counts.data?.due&&<button type="button" className="adm-btn adm-btn-sm" onClick={()=>q.set({view:"due",offset:null})}>만료 확인 {counts.data.due}건</button>}</div>
 {counts.status==="error"&&<p className="muted">업무 건수 조회 실패 · 목록을 별도로 확인합니다.</p>}
 <div className="adm-work-section-head"><div><h2>{VIEWS.find(v=>v[0]===view)?.[1]}</h2><p>{GUIDES[view]}</p></div><details className="adm-work-more" open={!primary?true:undefined}><summary>기타 업무·기록</summary><div>{VIEWS.slice(4).map(([key,label])=><button type="button" className="adm-btn adm-btn-sm" aria-pressed={view===key} key={key} onClick={()=>q.set({view:key,offset:null})}>{label}{key==="due"&&counts.data?.due!==undefined?" "+counts.data.due+"건":""}</button>)}</div></details></div>
 <DepositRows key={view+":"+offset} view={view} offset={offset} changeOffset={n=>q.set({offset:n||null},false)} onChanged={counts.reload}/></>;

}
function DepositRows({view,offset,changeOffset,onChanged}:{view:View;offset:number;changeOffset:(n:number)=>void;onChanged:()=>void}){
 const [rows,setRows]=useState<Row[]>([]),[more,setMore]=useState(false),[error,setError]=useState<unknown>(null),[updated,setUpdated]=useState<number|null>(null),[revision,setRevision]=useState(0),[notice,setNotice]=useState("");
 useEffect(()=>{let alive=true,busy=false;const controller=new AbortController();async function load(){if(busy)return;busy=true;try{const q=await adminClient().request<{items:Row[];hasMore:boolean}>("/admin/manual-transfer/queue?limit=50&offset="+offset+"&view="+view,{signal:controller.signal});if(alive){setRows(q.items);setMore(q.hasMore);setError(null);setUpdated(Date.now());}}catch(e){if(alive){setRows([]);setMore(false);setError(e);}}finally{busy=false;}}
 const first=window.setTimeout(()=>void load(),0);const t=window.setInterval(()=>{if(document.visibilityState==="visible")void load();},5000);const onVisible=()=>{if(document.visibilityState==="visible")void load();};document.addEventListener("visibilitychange",onVisible);return()=>{alive=false;controller.abort();clearTimeout(first);clearInterval(t);document.removeEventListener("visibilitychange",onVisible);};},[offset,view,revision]);
 const href=(id:string)=>withFrom("/admin/orders/"+encodeURIComponent(id),"/admin/deposits?view="+view+(offset?"&offset="+offset:""));
 return <>{notice&&<p role="status">{notice}</p>}<div className="adm-work-toolbar"><span className="muted">{updated?freshLabel(updated):"조회 중"} · 5초 자동 갱신</span><button type="button" className="adm-btn adm-btn-sm" onClick={()=>setRevision(v=>v+1)}>새로고침</button></div>
 {error?<ErrorState error={error} onRetry={()=>setRevision(v=>v+1)}/>:!updated?<LoadingRows cols={6}/>:rows.length===0?<div className="adm-table-wrap"><EmptyState title="이 목록에 해당하는 주문이 없습니다"/></div>:<div className="adm-task-rows">{rows.map(r=>{const s=phase(r);return <article key={r.id} className="adm-task-row" data-attention={view==="reported"||view==="unresolved"||view==="refunds"}><div className="adm-task-identity"><strong>{r.customerName??"예매자 정보 없음"}</strong><span className="muted">{formatSessionShort(r.starts_at)} · {r.seat_count}석</span><Link className="adm-link mono" href={href(r.id)}>{r.order_number}</Link></div><div className="adm-task-bank">{view==="refunds"?<><span>진행 중 환불 금액</span><strong>{formatWon(r.refund_amount)}</strong></>:<><span>입금자</span><b>{r.depositSenderName??"—"}</b><strong>{formatWon(r.total_amount)}</strong></>}</div><div className="adm-task-state"><Badge tone={view==="refunds"?"amber":view==="unresolved"?"amber":s.tone}>{view==="refunds"?(r.refund_verifying?"송금 확인 "+r.refund_verifying+"건"+(r.refund_requested?" · 요청 "+r.refund_requested+"건":""):"환불 처리 대기 "+r.refund_requested+"건"):view==="unresolved"?"예외 "+r.unresolved_count+"건":s.label}</Badge><span>{view==="completed"?formatDateTime(r.completed_at):view==="refunds"?"처리할 환불 "+r.refund_count+"건":r.deposit_reported_at?"요청 "+formatDateTime(r.deposit_reported_at):"보호 종료 "+formatDateTime(r.hold_expires_at)}</span>{view==="requests"&&<span>요청 기록 {r.request_count}건</span>}</div><div className="adm-task-state">{view==="reported"&&r.review_count===0&&r.request_count===0?<QuickReceiptApproval orderId={r.id} amount={r.total_amount} payer={r.depositSenderName} deadline={r.deposit_due_at} onDone={m=>{setNotice(m);setRevision(n=>n+1);onChanged();}}/>:null}<Link className={view==="refunds"?"adm-btn adm-btn-primary":"adm-link"} href={href(r.id)}>{view==="refunds"?"환불 처리":view==="unresolved"?"예외 확인":"상세 보기"}</Link></div></article>;})}</div>}
 {updated&&!error&&<Pagination offset={offset} limit={50} count={rows.length} hasMore={more} onChange={changeOffset}/>}</>;
}
