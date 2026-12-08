"use client";
import {useEffect,useState} from "react";
import Link from "../ui/link";
import {useQueryState,oneOf,parseOffset} from "../ui/query-state";
import {withFrom} from "../model/back";
import {adminClient} from "../api/client";
import {Badge,PageHeader,ErrorState,EmptyState,LoadingRows,Pagination,freshLabel} from "../ui/primitives";
import {formatWon,formatDateTime,formatSessionShort} from "../model/format";
import {QuickTabs} from "../orders/search-ui";
import {useAsync} from "../ui/hooks";
type Row={id:string;status:string;order_number:string;total_amount:string;customerName:string|null;customerPhone:string|null;depositSenderName:string|null;deposit_due_at:string;hold_expires_at:string;deposit_reported_at:string|null;server_now:string;seat_count:number;starts_at:string;phase:string;review_count:number;unresolved_count:number;refund_count:number;request_count:number};
type Counts={reported:number;due:number;unresolved:number;refunds:number;pending:number;requests:number};
const VIEWS=[["reported","입금 신고"],["due","만료 대상"],["unresolved","미정리 예외"],["refunds","환불 진행"],["pending","전체 입금 대기"],["exceptions","전체 예외"],["requests","고객 요청 기록"]] as const;
type View=typeof VIEWS[number][0];
const GUIDES:Record<View,string>={reported:"은행 내역을 대조하고 정상 입금이면 예매를 확정합니다.",due:"보호 시간이 끝난 미신고 주문입니다. 신고 여부를 서버에서 다시 확인합니다.",unresolved:"결제 연결 또는 반환이 확인되지 않은 입금 예외를 검토합니다.",refunds:"등록된 환불의 현재 단계에서 처리합니다.",pending:"아직 결제가 확정되지 않은 주문을 모두 확인합니다.",exceptions:"처리가 끝난 기록을 포함해 입금 예외를 조회합니다.",requests:"고객 접수 이력입니다. 요청 해결 여부를 뜻하지 않습니다."};
function phase(r:Row):{label:string;tone:"amber"|"blue"|"gray"|"green"|"purple"}{
 if(r.status==="PAID")return {label:"예매 확정",tone:"green"};
 if(r.status==="REFUNDED")return {label:"전액 환불",tone:"purple"};
 if(r.status==="CANCELED")return {label:"취소",tone:"gray"};
 if(r.status==="EXPIRED")return {label:"만료",tone:"gray"};
 if(r.phase==="REPORTED")return {label:"신고 접수",tone:"amber"};
 if(r.phase==="RELEASE_DUE")return {label:"반환 대상",tone:"gray"};
 if(r.phase==="REPORT_ONLY")return {label:"신고 대기",tone:"blue"};
 return {label:r.phase==="DEPOSIT_OPEN"?"입금 대기":"상태 확인",tone:"blue"};
}
export function DepositQueue(){
 const q=useQueryState(),view=oneOf(q.get("view"),VIEWS.map(v=>v[0]))??"reported",offset=parseOffset(q.get("offset"));
 const counts=useAsync(signal=>adminClient().request<Counts>("/admin/manual-transfer/work-counts",{signal}),[]);
 useEffect(()=>{const t=window.setInterval(()=>{if(document.visibilityState==="visible")counts.reload();},10000);return()=>clearInterval(t);},[counts.reload]);
 const shortcuts=[["reported","신고 확인"],["due","만료 대상"],["unresolved","미정리 예외"],["refunds","환불 진행"]] as const;
 return <><PageHeader title="입금·환불 업무" description="처리할 주문을 찾아 예매 상세에서 작업합니다." actions={<Link className="adm-btn" href="/admin/orders">전체 예매</Link>}/>
 <div className="adm-work-cards">{shortcuts.map(([key,label])=><button key={key} type="button" className="adm-work-card" aria-pressed={view===key} onClick={()=>q.set({view:key,offset:null})}><span>{label}</span><strong>{counts.status==="error"?"—":counts.data?.[key]??"…"}</strong><small>{view===key?"선택됨":"목록 보기"}</small></button>)}</div>
 {counts.status==="error"&&<p className="muted">업무 건수 조회 실패 · 목록은 별도로 확인합니다.</p>}
 <div className="adm-finder"><div className="adm-finder-bar"><QuickTabs tabs={VIEWS.map(([key,label])=>({key,label}))} value={view} onChange={v=>q.set({view:v,offset:null})} label="업무 구분"/></div></div>
 <p className="muted">{GUIDES[view]}</p><DepositRows key={view+":"+offset} view={view} offset={offset} changeOffset={n=>q.set({offset:n||null},false)}/></>;
}
function DepositRows({view,offset,changeOffset}:{view:View;offset:number;changeOffset:(n:number)=>void}){
 const [rows,setRows]=useState<Row[]>([]),[more,setMore]=useState(false),[error,setError]=useState<unknown>(null),[updated,setUpdated]=useState<number|null>(null),[revision,setRevision]=useState(0);
 useEffect(()=>{let alive=true,busy=false;const controller=new AbortController();async function load(){if(busy)return;busy=true;try{const q=await adminClient().request<{items:Row[];hasMore:boolean}>("/admin/manual-transfer/queue?limit=50&offset="+offset+"&view="+view,{signal:controller.signal});if(alive){setRows(q.items);setMore(q.hasMore);setError(null);setUpdated(Date.now());}}catch(e){if(alive){setRows([]);setMore(false);setError(e);}}finally{busy=false;}}
 const first=window.setTimeout(()=>void load(),0);const t=window.setInterval(()=>{if(document.visibilityState==="visible")void load();},5000);const onVisible=()=>{if(document.visibilityState==="visible")void load();};document.addEventListener("visibilitychange",onVisible);return()=>{alive=false;controller.abort();clearTimeout(first);clearInterval(t);document.removeEventListener("visibilitychange",onVisible);};},[offset,view,revision]);
 const href=(id:string)=>withFrom("/admin/orders/"+encodeURIComponent(id),"/admin/deposits?view="+view+(offset?"&offset="+offset:""));
 return <><div className="adm-work-toolbar"><span className="muted">{updated?freshLabel(updated):"조회 중"} · 5초 자동 갱신</span><button type="button" className="adm-btn adm-btn-sm" onClick={()=>setRevision(v=>v+1)}>새로고침</button></div>
 {error?<ErrorState error={error} onRetry={()=>setRevision(v=>v+1)}/>:!updated?<LoadingRows cols={6}/>:rows.length===0?<div className="adm-table-wrap"><EmptyState title="이 목록에 해당하는 주문이 없습니다"/></div>:<div className="adm-table-wrap"><table className="adm-table adm-table-cards"><thead><tr><th>예매번호 · 상태</th><th>예매자 / 입금자</th><th>공연 회차</th><th className="num">주문 금액</th><th>업무 상태</th><th aria-label="처리"/></tr></thead><tbody>{rows.map(r=>{const s=phase(r);return <tr key={r.id}><td className="adm-card-title"><Link className="adm-link mono" href={href(r.id)}>{r.order_number}</Link><div className="mt-1"><Badge tone={s.tone}>{s.label}</Badge></div></td><td data-label="예매자"><strong>{r.customerName??"—"}</strong><div className="muted">{r.customerPhone??"—"}</div><div>입금자 {r.depositSenderName??"—"}</div></td><td data-label="회차">{formatSessionShort(r.starts_at)}<div className="muted">{r.seat_count}석</div></td><td data-label="금액" className="num">{formatWon(r.total_amount)}</td><td data-label="업무"><div>{r.deposit_reported_at?"신고 "+formatDateTime(r.deposit_reported_at):"보호 종료 "+formatDateTime(r.hold_expires_at)}</div>{r.unresolved_count>0&&<div><Badge tone="amber">미정리 예외 {r.unresolved_count}건</Badge></div>}{r.refund_count>0&&<div>환불 {r.refund_count}건 진행</div>}{view==="requests"&&<div>요청 기록 {r.request_count}건</div>}</td><td data-label="상세"><Link className="adm-btn adm-btn-sm" href={href(r.id)}>상세 보기</Link></td></tr>;})}</tbody></table></div>}
 {updated&&!error&&<Pagination offset={offset} limit={50} count={rows.length} hasMore={more} onChange={changeOffset}/>}</>;
}
