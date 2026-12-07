"use client";
import {useCallback,useEffect,useRef,useState} from "react";
import Link from "next/link";
import {useRouter} from "next/navigation";
import {apiPost,IdentityApiError} from "@/components/identity/identity-api";
import {readWish,clearWishSeats,type WishSeat} from "@/components/booking/wish-seats";
import {useServerCountdown,formatMmSs} from "./use-server-countdown";
import type {OrderView} from "@/server/booking/order-read";
const button="min-h-12 rounded bg-btn px-5 font-semibold text-white disabled:opacity-50";
const input="w-full rounded border border-rule px-3 py-3";
const won=(n:number)=>n.toLocaleString("ko-KR")+"원";
const msg=(e:unknown)=>e instanceof IdentityApiError?e.message:"요청을 확인하지 못했습니다. 다시 시도해 주세요.";
export function ManualTransferCheckout({sessionId,orderId}:{sessionId:string;orderId:string}){
 const router=useRouter();
 const [wish,setWish]=useState<{seats:WishSeat[];key:string}|null|undefined>(undefined);
 const [name,setName]=useState(""),[phone,setPhone]=useState(""),[payer,setPayer]=useState("");
 const [busy,setBusy]=useState(false),[error,setError]=useState("");
 const inFlight=useRef(false);
 useEffect(()=>{const t=window.setTimeout(()=>setWish(readWish(sessionId)),0);return ()=>clearTimeout(t);},[sessionId]);
 if(orderId)return <TransferStatus key={orderId} orderId={orderId}/>;
 async function submit(){
 if(!wish||inFlight.current)return;
 inFlight.current=true;setBusy(true);setError("");
 try{
 const r=await apiPost<{orderId:string;paymentMode:string}>("/manual-transfer/orders",{sessionId,sessionSeatIds:wish.seats.map(s=>s.id),customerName:name,customerPhone:phone,depositSenderName:payer},{"Idempotency-Key":wish.key});
 if(!r.orderId||r.paymentMode!=="MANUAL_TRANSFER")throw Error("unexpected response");
 clearWishSeats();router.replace("/booking/transfer?orderId="+encodeURIComponent(r.orderId));
 }catch(e){setError(msg(e));if(e instanceof IdentityApiError&&e.code==="ACTIVE_ORDER_EXISTS"&&typeof e.details.activeOrderId==="string")router.replace("/booking/transfer?orderId="+encodeURIComponent(e.details.activeOrderId));}
 finally{inFlight.current=false;setBusy(false);}
 }
 if(wish===undefined)return <p>좌석 정보 확인 중…</p>;
 if(!wish)return <div><p>선택한 좌석 정보가 없습니다.</p><Link href="/booking">회차 선택으로 돌아가기</Link></div>;
 return <form className="flex flex-col gap-4" onSubmit={e=>{e.preventDefault();void submit();}}>
 <h1 className="text-2xl font-bold">예매자 정보 입력</h1><p>아직 좌석은 확보되지 않았습니다. 입금 안내를 요청하면 서버가 좌석을 다시 확인합니다.</p>
 <div className="border-y border-rule py-4">{wish.seats.map(s=>s.label).join(", ")} · {won(wish.seats.reduce((n,s)=>n+s.price,0))}</div>
 <label>예매자 이름<input className={input} required maxLength={100} value={name} onChange={e=>setName(e.target.value)} disabled={busy}/></label>
 <label>전화번호<input className={input} required type="tel" maxLength={16} value={phone} onChange={e=>setPhone(e.target.value)} disabled={busy}/></label>
 <label>입금자명<input className={input} required maxLength={100} value={payer} onChange={e=>setPayer(e.target.value)} disabled={busy}/></label>
 <p className="text-sm">이름과 연락처는 직접 입력한 정보이며 실명 인증 정보가 아닙니다. 테스트용 가상 정보만 입력해 주세요.</p>
 {error&&<p role="alert">{error}</p>}<button className={button} disabled={busy}>{busy?"주문 생성 중…":"예매 신청 및 입금 안내"}</button>
 <Link href={"/booking/seats?session="+encodeURIComponent(sessionId)}>좌석 다시 선택</Link></form>;
}
function TransferStatus({orderId}:{orderId:string}){
 const [order,setOrder]=useState<OrderView|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
 const inFlight=useRef(false);
 const requestSequence=useRef(0);
 const load=useCallback(async (signal?:AbortSignal)=>{
 const seq=++requestSequence.current;
 try{
 const res=await fetch("/api/v1/orders/"+encodeURIComponent(orderId),{cache:"no-store",credentials:"same-origin",signal});
 if(!res.ok)throw Error("예매 정보를 확인할 수 없습니다. 동일 카카오 계정으로 다시 인증해 주세요.");
 const r=await res.json() as OrderView;
 if(r.paymentMode!=="MANUAL_TRANSFER"||r.orderId!==orderId)throw Error("계좌이체 주문을 확인할 수 없습니다.");
 if(!signal?.aborted&&seq===requestSequence.current){setOrder(r);setError("");}
 }catch(e){if(!signal?.aborted&&seq===requestSequence.current){setOrder(null);setError(e instanceof Error?e.message:"상태 조회 실패");}}
 },[orderId]);
 useEffect(()=>{const c=new AbortController();const first=window.setTimeout(()=>void load(c.signal),0);const t=window.setInterval(()=>{if(document.visibilityState==="visible")void load(c.signal);},5000);const visible=()=>{if(document.visibilityState==="visible")void load(c.signal);};document.addEventListener("visibilitychange",visible);return()=>{c.abort();clearTimeout(first);clearInterval(t);document.removeEventListener("visibilitychange",visible);};},[load]);
 async function report(){
 if(inFlight.current)return;inFlight.current=true;setBusy(true);
 try{await apiPost("/manual-transfer/orders/"+encodeURIComponent(orderId)+"/report",{});await load();}catch(e){setError(msg(e));}finally{inFlight.current=false;setBusy(false);}
 }
 return <div className="flex flex-col gap-4"><h1 className="text-2xl font-bold">계좌이체 예매</h1>{error&&<p role="alert">{error}</p>}{order?<TransferDetails order={order} busy={busy} report={()=>void report()}/>:<p>주문 정보를 확인하고 있습니다.</p>}<Link href="/orders">내 예매 확인</Link></div>;
}
function TransferDetails({order,busy,report}:{order:OrderView;busy:boolean;report:()=>void}){
 const remaining=useServerCountdown(order.depositDueAt??order.holdExpiresAt,order.serverNow);
 const protection=useServerCountdown(order.holdExpiresAt,order.serverNow);
 const reported=order.transferPhase==="REPORTED",pending=order.status==="PENDING";
 const depositOpen=pending&&!reported&&order.transferPhase==="DEPOSIT_OPEN"&&(remaining??0)>0;
 const canReport=pending&&!reported&&(order.transferPhase==="DEPOSIT_OPEN"||order.transferPhase==="REPORT_ONLY")&&(protection??0)>0;
 const [copyError,setCopyError]=useState("");
 return <><p>{order.orderNumber} · {order.items.map(i=>i.seatLabel).join(", ")}</p>
 <strong className="text-xl">{won(order.totalAmount)}</strong>
 {pending?reported?<p role="status">입금 확인 대기 중입니다. 관리자가 실제 입금을 확인하면 예매가 확정됩니다.</p>:<>
 {depositOpen?<p className="text-2xl font-bold tabular-nums">{formatMmSs(remaining!)}</p>:<p>입금 시간이 종료되었습니다. 새로 송금하지 마세요.</p>}
 <div className="border border-rule p-4"><strong>테스트용 계좌 안내</strong><p>실제 입금하지 마세요. 운영 계좌는 아직 연결되지 않았습니다.</p><button type="button" className="underline" onClick={()=>void navigator.clipboard.writeText(String(order.totalAmount)).catch(()=>setCopyError("복사할 수 없습니다."))}>입금 금액 복사</button>{copyError&&<p>{copyError}</p>}</div>
 {canReport?<><p>이미 입금한 경우에만 신고해 주세요. 테스트에서는 가상 입금으로 검수합니다.</p><button className={button} disabled={busy} onClick={report}>{busy?"신고 접수 중…":"입금완료 신고"}</button></>:<p>좌석 보호 종료 대상입니다. 이미 입금했다면 관리자에게 문의해 주세요.</p>}</>:order.status==="PAID"?<><strong>예매 확정</strong>{order.items.map(i=><p key={i.sessionSeatId}>{i.seatLabel} · {i.ticketNumber??"티켓 확인 필요"}</p>)}<Link href={"/booking/orders/"+encodeURIComponent(order.orderId)+"/result"}>예매 확인서</Link></>:<p>주문 상태: {order.status}</p>}</>;
}
