"use client";
import {useEffect,useState} from "react";
import Link from "next/link";
import {useQueryState,oneOf} from "../ui/query-state";
import {withFrom} from "../model/back";
import {adminClient} from "../api/client";
type Row={id:string;status:string;order_number:string;total_amount:string;customerName:string|null;customerPhone:string|null;depositSenderName:string|null;deposit_due_at:string;hold_expires_at:string;deposit_reported_at:string|null;server_now:string;seat_count:number;starts_at:string;phase:string;review_count:number;unresolved_count:number;refund_count:number;request_count:number};

const PHASE:Record<string,string>={REPORTED:"입금 신고",DEPOSIT_OPEN:"입금 가능",REPORT_ONLY:"추가 보호",RELEASE_DUE:"반환 대상",CLOSED:"종료된 주문"};
const won=(v:string)=>Number(v).toLocaleString("ko-KR")+"원";
const date=(v:string)=>new Date(v).toLocaleString("ko-KR",{timeZone:"Asia/Seoul"});
const errorText=(e:unknown)=>e instanceof Error?e.message:"요청을 처리하지 못했습니다.";
const VIEWS=[["reported","신고 확인"],["due","만료 대상"],["pending","전체 입금 대기"],["unresolved","미정리 입금 예외"],["exceptions","전체 입금 예외"],["refunds","환불 진행"],["requests","고객 요청 기록"]] as const;
type View=typeof VIEWS[number][0];
export function DepositQueue(){
 const q=useQueryState();const view=oneOf(q.get("view"),VIEWS.map(v=>v[0]))??"reported";const setView=(v:View)=>q.set({view:v});
 return <div className="flex flex-col gap-4"><h1 className="text-2xl font-bold">입금 관리</h1><div className="flex flex-wrap gap-2" aria-label="업무 목록 구분">{VIEWS.map(([id,label])=><button key={id} type="button" aria-pressed={view===id} className={view===id?"adm-btn adm-btn-primary":"adm-btn"} onClick={()=>setView(id)}>{label}</button>)}</div><DepositRows key={view} view={view}/></div>;
}
function DepositRows({view}:{view:View}){
 const [rows,setRows]=useState<Row[]>([]),[more,setMore]=useState(false),[page,setPage]=useState(0),[error,setError]=useState(""),[ready,setReady]=useState(false);
 
 useEffect(()=>{let alive=true,busy=false;const controller=new AbortController();async function load(){if(busy)return;busy=true;try{const q=await adminClient().request<{items:Row[];hasMore:boolean}>("/admin/manual-transfer/queue?limit=50&offset="+page*50+"&view="+view,{signal:controller.signal});if(alive){setRows(q.items);setMore(q.hasMore);setError("");setReady(true);}}catch(e){if(alive){setRows([]);setMore(false);setError(errorText(e));setReady(true);}}finally{busy=false;}}
 const first=window.setTimeout(()=>void load(),0);const t=window.setInterval(()=>{if(document.visibilityState==="visible")void load();},5000);const onVisible=()=>{if(document.visibilityState==="visible")void load();};document.addEventListener("visibilitychange",onVisible);return()=>{alive=false;controller.abort();clearTimeout(first);clearInterval(t);document.removeEventListener("visibilitychange",onVisible);};},[page,view]);
 return <div className="flex flex-col gap-4"><p>테스트 전용 · 5초 자동 갱신 · 실제 송금 금지</p>{(view==="exceptions"||view==="unresolved")&&<p>입금 예외가 기록된 주문입니다. 반환 또는 결제 연결이 확인되지 않은 기록을 먼저 표시합니다.</p>}{view==="requests"&&<p>고객 접수 기록이 있는 주문입니다. 기록은 요청의 해결 완료를 뜻하지 않습니다.</p>}{error&&<p role="alert">{error}</p>}
 {!ready&&!error&&<p role="status">목록 확인 중입니다.</p>}{ready&&rows.length===0&&!error&&<p>현재 이 목록에 해당하는 주문이 없습니다.</p>}
 {rows.map(r=><article key={r.id} className="rounded border p-4"><div className="flex flex-wrap items-center justify-between gap-2"><strong>{r.customerName??"이름 없음"} · {won(r.total_amount)}</strong><span>{PHASE[r.phase]??r.phase}{r.review_count>0?` · 예외 ${r.review_count}건 (미정리 ${r.unresolved_count}건)`:""}{r.refund_count>0?` · 환불 진행 ${r.refund_count}건`:""}{r.request_count>0?` · 고객 요청 ${r.request_count}건`:""}</span></div><p>{r.order_number} · {r.seat_count}석 · {date(r.starts_at)}</p><p>입금자 {r.depositSenderName??"미확인"} · {r.customerPhone??"연락처 없음"}</p><p>입금 기한 {date(r.deposit_due_at)} · {r.deposit_reported_at?"신고 "+date(r.deposit_reported_at):"보호 종료 "+date(r.hold_expires_at)}</p><Link className="adm-btn adm-btn-sm" href={withFrom("/admin/orders/"+encodeURIComponent(r.id),"/admin/deposits?view="+view)}>주문 상세 · {(view==="exceptions"||view==="unresolved")?"예외 확인":view==="refunds"?"환불 처리":view==="requests"?"요청 확인":view==="due"?"만료 처리":"입금 확인"}</Link></article>)}
 <div className="flex gap-3"><button className="adm-btn" disabled={page===0} onClick={()=>{setReady(false);setRows([]);setMore(false);setPage(p=>p-1);}}>이전</button><span>{page+1} 페이지</span><button className="adm-btn" disabled={!more} onClick={()=>{setReady(false);setRows([]);setMore(false);setPage(p=>p+1);}}>다음</button></div>
 </div>;
}
