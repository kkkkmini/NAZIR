"use client";
import {Suspense,useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {useAdminSession} from "../shell/session";
import {adminClient} from "../api/client";
import {useAsync} from "../ui/hooks";
import {ErrorState,LoadingRows} from "../ui/primitives";
import {formatDateTime} from "../model/format";
import {AuditLogView} from "../audit/audit-log";
import {useSettingsDirectory,type DirectoryAdmin} from "./directory";
import {describeError,errorCode} from "../model/errors";
import Link from "../ui/link";

export type SettingsTab="account"|"admins"|"audit"|"backup"|"health";
const TABS: {id:SettingsTab;label:string}[]=[
 {id:"account",label:"내 계정"},{id:"admins",label:"관리자 관리"},
 {id:"audit",label:"작업 기록"},{id:"backup",label:"데이터 백업"},{id:"health",label:"서비스 상태"}
];
const roleLabel=(role:string)=>role==="SUPER_ADMIN"?"최고 관리자":"운영 담당자";
const minute=(iso:string|null)=>iso?formatDateTime(iso).slice(5):"로그인 기록 없음";
export function SettingsModal({initial,onClose}:{initial:SettingsTab;onClose:()=>void}){
 const [tab,setTab]=useState(initial);
 const ref=useRef<HTMLDialogElement>(null);
 const selected=TABS.find(t=>t.id===tab)??TABS[0];
 useEffect(()=>{const dialog=ref.current;if(dialog&&!dialog.open)dialog.showModal();return()=>{if(dialog?.open)dialog.close();};},[]);
 return <dialog ref={ref} className="adm-settings-dialog" aria-labelledby="settings-modal-title" onCancel={e=>{e.preventDefault();onClose();}} onClick={e=>{if(e.target===e.currentTarget)onClose();}}>
  <header className="adm-settings-header"><h2 id="settings-modal-title">설정</h2><button className="adm-settings-close" type="button" aria-label="설정 닫기" onClick={onClose}>×</button></header>
  <div className="adm-settings-layout">
   <nav className="adm-settings-tabs" aria-label="설정 메뉴">{TABS.map(t=><button key={t.id} type="button" aria-current={selected.id===t.id?"page":undefined} onClick={()=>setTab(t.id)}>{t.label}</button>)}</nav>
   <div className="adm-settings-pane" data-settings-tab={selected.id}><SettingsPane tab={selected.id}/></div>
  </div>
 </dialog>;
}
export function SettingsPane({tab}:{tab:SettingsTab}){
 return <>{tab!=="audit"&&tab!=="admins"&&<div className="adm-settings-sectionHead"><h3>{TABS.find(t=>t.id===tab)?.label}</h3></div>}
 {tab==="account"?<AccountPane/>:tab==="admins"?<DirectoryPane/>:tab==="audit"?<Suspense fallback={<LoadingRows/>}><AuditLogView embedded/></Suspense>:tab==="backup"?<BackupPane/>:<HealthPane/>}</>;
}
function Rows({rows}:{rows:[string,string|number][]}){
 return <dl className="adm-settings-rows">{rows.map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}
type AccountDraft={id:string|null;name:string;email:string;phone:string;role:"STAFF"|"SUPER_ADMIN";active:boolean};
const editDraft=(a:DirectoryAdmin):AccountDraft=>({id:a.id,name:a.name,email:a.email??"",phone:a.phone??"",role:a.role,active:a.active});
function AccountEditor({draft:initial,self,onClose,onSaved}:{draft:AccountDraft;self:boolean;onClose:()=>void;onSaved:()=>void}){
 const [draft,setDraft]=useState(initial),[error,setError]=useState(""),[busy,setBusy]=useState(false);const lock=useRef(false);
 async function save(){if(lock.current)return;lock.current=true;setBusy(true);setError("");try{await adminClient().request("/admin/settings-directory",{method:"POST",body:draft});onSaved();}catch(e){setError(errorCode(e)==="RATE_LIMIT_UNAVAILABLE"?"저장 요청을 확인하는 시스템에 문제가 있습니다. 잠시 후 다시 시도해 주세요.":describeError(e));}finally{lock.current=false;setBusy(false);}}
 return <form className="adm-settings-editor" onSubmit={e=>{e.preventDefault();void save();}}>
  <div className="adm-settings-editorHead"><h4>{draft.id?"관리자 정보 수정":"관리자 추가"}</h4><p className="adm-settings-note">{self?"이름과 전화번호를 수정할 수 있습니다. 이메일은 로그인 계정으로 유지됩니다.":"권한 또는 활성 상태를 변경하면 기존 로그인 세션이 종료됩니다."}</p></div>
  <div className="adm-settings-editorFields"><label>이름<input className="adm-input" required maxLength={100} value={draft.name} onChange={e=>setDraft(x=>({...x,name:e.target.value}))}/></label>
  <label>이메일<input className="adm-input" required type="email" disabled={self} value={draft.email} onChange={e=>setDraft(x=>({...x,email:e.target.value}))}/></label>
  <label>전화번호<input className="adm-input" required type="tel" placeholder="010-0000-0000" value={draft.phone} onChange={e=>setDraft(x=>({...x,phone:e.target.value}))}/></label>
  {!self&&<><label>권한<select className="adm-input" value={draft.role} onChange={e=>setDraft(x=>({...x,role:e.target.value==="SUPER_ADMIN"?"SUPER_ADMIN":"STAFF"}))}><option value="STAFF">운영 담당자</option><option value="SUPER_ADMIN">최고 관리자</option></select></label></>}</div>
  {error&&<p className="adm-settings-saveError" role="alert">{error}</p>}<div className="adm-settings-sectionHead"><button type="button" className="adm-btn" disabled={busy} onClick={onClose}>취소</button><button className="adm-btn adm-btn-primary" disabled={busy} type="submit">{busy?"저장 중…":"저장"}</button></div>
 </form>;
}
function AccountPane(){
 const {me,refreshProfile}=useAdminSession(),d=useSettingsDirectory(),[editing,setEditing]=useState(false);
 const self=d.data?.items.find(x=>x.id===me.id);
 if(d.status==="error")return <ErrorState error={d.error} onRetry={d.reload}/>;
 if(d.status==="loading"||!self)return <LoadingRows/>;
 if(editing&&d.data?.managed)return <AccountEditor draft={editDraft(self)} self onClose={()=>setEditing(false)} onSaved={()=>{setEditing(false);d.reload();void refreshProfile?.();}}/>;
 return <><div className="adm-settings-accountHero"><span className="adm-settings-largeAvatar">{self.name.slice(0,1)}</span><div><strong>{self.name}</strong><small>{roleLabel(me.role)}</small></div>{d.data?.managed&&<button className="adm-btn" type="button" onClick={()=>setEditing(true)}>정보 수정</button>}</div><Rows rows={[["이름",self.name],["이메일",self.email??"—"],["전화번호",self.phone??"미등록"],["권한",roleLabel(me.role)],["최근 로그인",minute(self.lastLoginAt)]]}/>
 {!d.data?.managed&&<p className="adm-settings-note">현재 환경에서는 계정 정보 수정이 비활성화되어 있습니다.</p>}</>;
}
type LifecycleAction="DEACTIVATE"|"ACTIVATE"|"DELETE";
function AccountMenu({account,self,onEdit,onAction}:{account:DirectoryAdmin;self:boolean;onEdit:()=>void;onAction:(action:LifecycleAction)=>void}){
 const trigger=useRef<HTMLButtonElement>(null),menu=useRef<HTMLDivElement>(null);
 const [position,setPosition]=useState<{host:HTMLElement;left:number;top:number}|null>(null);
 function close(focus=false){setPosition(null);if(focus)trigger.current?.focus();}
 function open(){
  const el=trigger.current;if(!el)return;const host=el.closest("dialog")??document.body;
  const bounds=host===document.body?{left:0,right:window.innerWidth,top:0,bottom:window.innerHeight}:host.getBoundingClientRect(),r=el.getBoundingClientRect(),width=174,height=self?48:128;
  setPosition({host,left:Math.max(bounds.left+8,Math.min(r.right-width,bounds.right-width-8)),top:r.bottom+height+8<=bounds.bottom?r.bottom+5:Math.max(bounds.top+8,r.top-height-5)});
 }
 useEffect(()=>{
  if(!position)return;menu.current?.querySelector("button")?.focus({preventScroll:true});
  const outside=(e:PointerEvent)=>{if(!menu.current?.contains(e.target as Node)&&!trigger.current?.contains(e.target as Node))setPosition(null);};
  const scroll=(e:Event)=>{if(!menu.current?.contains(e.target as Node))setPosition(null);};const resize=()=>setPosition(null);
  document.addEventListener("pointerdown",outside);document.addEventListener("scroll",scroll,true);window.addEventListener("resize",resize);
  return()=>{document.removeEventListener("pointerdown",outside);document.removeEventListener("scroll",scroll,true);window.removeEventListener("resize",resize);};
 },[position]);
 return <><button ref={trigger} className="adm-settings-rowMore" type="button" aria-label={account.name+" 계정 메뉴"} aria-haspopup="menu" aria-expanded={!!position} onClick={()=>position?close():open()}><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg></button>
 {position&&createPortal(<div className="adm-settings-headerMenu adm-settings-accountMenu" ref={menu} role="menu" aria-label={account.name+" 계정 관리"} style={{left:position.left,top:position.top,width:174}} onKeyDown={e=>{if(e.key==="Escape"){e.preventDefault();e.stopPropagation();close(true);}else if(e.key==="Tab"){close(true);}else if(e.key==="ArrowDown"||e.key==="ArrowUp"){e.preventDefault();const items=Array.from(menu.current?.querySelectorAll("button")??[]);const i=items.indexOf(document.activeElement as HTMLButtonElement);items[(i+(e.key==="ArrowDown"?1:-1)+items.length)%items.length]?.focus();}}}>
 <button type="button" role="menuitem" onClick={()=>{close();onEdit();}}>정보 수정</button>
 {!self&&<><button type="button" role="menuitem" onClick={()=>{close();onAction(account.active?"DEACTIVATE":"ACTIVATE");}}>{account.active?"비활성화":"활성화"}</button><button className="adm-settings-dangerItem" type="button" role="menuitem" onClick={()=>{close();onAction("DELETE");}}>계정 삭제</button></>}
 </div>,position.host)}</>;
}
function AccountConfirmation({account,action,onClose,onSaved}:{account:DirectoryAdmin;action:LifecycleAction;onClose:()=>void;onSaved:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null),lock=useRef(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const label=action==="DELETE"?"계정 삭제":action==="DEACTIVATE"?"계정 비활성화":"계정 활성화";
 useEffect(()=>{const el=dialog.current;el?.showModal();return()=>{if(el?.open)el.close();};},[]);
 async function submit(){if(lock.current)return;lock.current=true;setBusy(true);setError("");try{await adminClient().request("/admin/settings-directory",{method:"POST",body:{id:account.id,action}});onSaved();}catch(e){setError(describeError(e));}finally{lock.current=false;setBusy(false);}}
 return <dialog ref={dialog} className="adm-settings-confirmDialog" aria-label={label} onCancel={e=>{e.preventDefault();e.stopPropagation();if(!lock.current)onClose();}}>
 <h3>{label}</h3><p><strong>{account.name}</strong>{account.email&&<span className="adm-settings-confirmEmail">{account.email}</span>}</p>
 <p>{action==="DELETE"?"관리자 목록에서 제거하고 로그인 접근을 차단합니다. 과거 작업 기록은 유지되며, 삭제한 이메일은 새 계정으로 다시 등록할 수 있습니다.":action==="DEACTIVATE"?"로그인 접근을 차단하고 기존 세션을 종료합니다. 이후 다시 활성화할 수 있습니다.":"이 계정의 로그인 접근을 다시 허용합니다."}</p>
 {error&&<p className="adm-settings-saveError" role="alert">{error}</p>}
 <div className="adm-settings-confirmActions"><button type="button" className="adm-btn" disabled={busy} onClick={onClose}>취소</button><button type="button" className={"adm-btn "+(action==="DELETE"?"adm-settings-dangerButton":"adm-btn-primary")} disabled={busy} onClick={()=>void submit()}>{busy?"처리 중…":label}</button></div>
 </dialog>;
}
function DirectoryPane(){
 const {me,refreshProfile}=useAdminSession(),d=useSettingsDirectory(),[query,setQuery]=useState(""),[draft,setDraft]=useState<AccountDraft|null>(null),[confirm,setConfirm]=useState<{account:DirectoryAdmin;action:LifecycleAction}|null>(null),[notice,setNotice]=useState("");
 const canEdit=me.role==="SUPER_ADMIN"&&!!d.data?.managed;
 const all=d.data?.items??[],rows=all.filter(a=>(a.name+" "+(a.email??"")+" "+(a.phone??"")).toLowerCase().includes(query.trim().toLowerCase()));
 if(draft&&canEdit)return <><div className="adm-settings-directoryTitle"><h3>관리자 관리</h3><button className="adm-settings-textButton" type="button" onClick={()=>setDraft(null)}>목록으로</button></div><AccountEditor draft={draft} self={draft.id===me.id} onClose={()=>setDraft(null)} onSaved={()=>{if(draft.id===me.id)void refreshProfile?.();setNotice(draft.id?"정보를 저장했습니다.":"관리자를 등록했습니다.");setDraft(null);d.reload();}}/></>;
 return <div className="adm-settings-directory">
  <div className="adm-settings-directoryTitle"><h3>관리자 관리</h3>{canEdit&&<button className="adm-btn adm-btn-primary" type="button" onClick={()=>{setNotice("");setDraft({id:null,name:"",email:"",phone:"",role:"STAFF",active:true});}}>+ 관리자 추가</button>}</div>
  <div className="adm-settings-directoryToolbar"><span className="adm-settings-count">전체 {all.length}명 · 활성 {all.filter(a=>a.active).length}명</span><div className="adm-settings-directorySearch"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></svg><input aria-label="관리자 검색" placeholder="관리자 검색" value={query} onChange={e=>setQuery(e.target.value)}/></div><button className="adm-settings-rowMore" type="button" aria-label="목록 새로고침" onClick={()=>{setNotice("");d.reload();}}><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2 6M20 4v7h-7"/></svg></button></div>
  {notice&&<p className="adm-settings-inlineNotice" role="status">{notice}</p>}
  {canEdit&&!d.data?.emailReady&&<p className="adm-settings-notice">관리자 등록은 가능하지만 신규 이메일 로그인은 아직 설정되지 않았습니다.</p>}
  {d.status==="error"?<ErrorState error={d.error} onRetry={d.reload}/>:d.status==="loading"||!d.data?<LoadingRows/>:<div className="adm-settings-accountTable"><table><thead><tr><th>관리자</th>{me.role==="SUPER_ADMIN"&&<th>전화번호</th>}<th>권한</th><th>상태 / 최근 로그인</th>{canEdit&&<th aria-label="계정 메뉴"/>}</tr></thead><tbody>{rows.map(a=><tr key={a.id}><td><strong>{a.name}{a.id===me.id&&<small className="adm-settings-selfLabel">나</small>}</strong>{a.email&&<small>{a.email}</small>}</td>{me.role==="SUPER_ADMIN"&&<td className="adm-settings-phone">{a.phone??"—"}</td>}<td>{roleLabel(a.role)}</td><td><span className={a.active&&(!a.managed||d.data?.emailReady)?"adm-settings-active":"adm-settings-inactive"}>{!a.active?"비활성":a.managed&&!d.data?.emailReady?"로그인 설정 대기":"활성"}</span><small>{minute(a.lastLoginAt)}</small></td>{canEdit&&<td>{(a.managed||a.id===me.id)&&<AccountMenu account={a} self={a.id===me.id} onEdit={()=>{setNotice("");setDraft(editDraft(a));}} onAction={action=>setConfirm({account:a,action})}/>}</td>}</tr>)}</tbody></table>{rows.length===0&&<p className="adm-settings-empty">검색 결과가 없습니다.</p>}</div>}
  {me.role==="SUPER_ADMIN"&&d.data&&!canEdit&&<p className="adm-settings-note">현재 환경에서는 관리자 계정 변경이 비활성화되어 있습니다.</p>}
  {confirm&&canEdit&&<AccountConfirmation account={confirm.account} action={confirm.action} onClose={()=>setConfirm(null)} onSaved={()=>{setNotice(confirm.action==="DELETE"?"계정을 삭제했습니다.":confirm.action==="DEACTIVATE"?"계정을 비활성화했습니다.":"계정을 활성화했습니다.");setConfirm(null);d.reload();}}/>}
 </div>;
}
type CashStatus={asOf:string;mirror:{pending:number;processing:number;sent:number;retry:number;dead:number}};
export function BackupPane(){
 const r=useAsync(signal=>adminClient().request<CashStatus>("/admin/manual-transfer/backup-status",{signal}),[]);
 return <div style={{display:"grid",gap:20,maxWidth:680}}>
 <section style={{border:"1px solid #e4e4e7",borderRadius:12,padding:20,display:"grid",gap:16}}>
 <div style={{display:"flex",alignItems:"flex-start",gap:14}}>
 <span style={{display:"grid",placeItems:"center",width:44,height:44,flexShrink:0,borderRadius:10,background:"#eaf4ed",color:"#247448"}}><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 9h8M8 13h8M8 17h8M12 9v8"/></svg></span>
 <div style={{minWidth:0}}><div style={{fontSize:12,color:"#71717a",marginBottom:5}}>Google 스프레드시트 · 비공개</div><h4 style={{fontSize:17,fontWeight:600,margin:0}}>공연 운영 상황판</h4><p className="adm-settings-note" style={{margin:"8px 0 0",lineHeight:1.7}}>예매, 입금, 환불 및 좌석 현황을 한곳에서 확인하세요.</p></div>
 </div>
 <div style={{display:"flex",flexWrap:"wrap",gap:8}}>{["예매 조회","입금·환불","좌석 배치도","현장 입장"].map(label=><span key={label} style={{background:"#f4f4f5",borderRadius:6,padding:"5px 9px",fontSize:12,color:"#52525b"}}>{label}</span>)}</div>
 <div style={{borderTop:"1px solid #eee",paddingTop:16,display:"flex",alignItems:"center",justifyContent:"space-between",flexWrap:"wrap",gap:12}}><span style={{fontSize:12,color:"#71717a",lineHeight:1.6}}>마지막 백업 시각은 시트 상단에서 확인할 수 있습니다.</span>
 <a className="adm-btn adm-btn-primary" style={{display:"inline-flex",alignItems:"center",gap:8,minHeight:38}} href="https://docs.google.com/spreadsheets/d/1xXRpCVHZ3LdVZ_ILbEXpjgkwOssyNel-XYnVc2lle9M/edit?gid=81001#gid=81001" target="_blank" rel="noopener noreferrer">운영 상황판 열기<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M13 5h6v6M19 5l-9 9M19 14v5H5V5h5"/></svg></a></div>
 </section>
 <details style={{border:"1px solid #e4e4e7",borderRadius:12,padding:16}}><summary style={{cursor:"pointer",fontWeight:500,fontSize:14}}>전송 작업 진단</summary><div style={{marginTop:16}}><div className="adm-settings-sectionHead"><h4>DB 전송 대기열</h4><button className="adm-btn adm-btn-sm" type="button" onClick={r.reload}>새로고침</button></div>
 <p className="adm-settings-note">아래 기록은 실제 스프레드시트 저장 시각과 별개입니다.</p>
 {r.status==="error"?<ErrorState error={r.error} onRetry={r.reload}/>:r.status==="loading"||!r.data?<LoadingRows/>:<Rows rows={[["조회 기준",formatDateTime(r.data.asOf)],["전송 기록",r.data.mirror.sent+"건"],["대기 / 처리 중",(r.data.mirror.pending+r.data.mirror.processing)+"건"],["재시도 / 실패",(r.data.mirror.retry+r.data.mirror.dead)+"건"]]}/>}</div></details></div>;
}

type Health={asOf:string;orderMismatch:number;holdMismatch:number;ticketMismatch:number;quotaMismatch:number;missingHistory:number;jobs:{job:string;startedAt:string;finishedAt:string|null;outcome:string|null}[]};
function HealthPane(){
 const h=useAsync(signal=>adminClient().request<Health>("/admin/manual-transfer/health",{signal}),[]);
 if(h.status==="error")return <ErrorState error={h.error} onRetry={h.reload}/>;
 if(h.status==="loading"||!h.data)return <LoadingRows/>;
 const data=h.data;const job=(id:string)=>{const j=data.jobs.find(x=>x.job===id);return j?.outcome==="SUCCESS"?"최근 실행 성공":j?.outcome==="FAILED"?"최근 실행 실패":j?"종료 기록 없음":"실행 기록 없음";};
 return <><div className="adm-settings-sectionHead"><h4>최근 확인 결과</h4><button className="adm-btn adm-btn-sm" type="button" onClick={h.reload}>새로고침</button></div>
 <Rows rows={[["DB 조회","성공"],["좌석 자동 만료",job("expire-orders")],["Sheets 전송 작업",job("deliver-outbox")],["카카오 로그인","별도 확인 필요"],["관리자 이메일 인증","별도 확인 필요"]]}/>
 <p className="adm-settings-note">기준 {formatDateTime(data.asOf)} · 최근 실행 결과이며 현재 서비스 전체의 정상 작동을 보장하지 않습니다.</p>
 <details><summary>기술 진단</summary><Rows rows={[["주문 좌석·금액 불일치",data.orderMismatch],["점유 상태 불일치",data.holdMismatch],["티켓 소유권 불일치",data.ticketMismatch],["좌석 수량 불일치",data.quotaMismatch],["Outbox 이력 누락",data.missingHistory]]}/><p className="adm-settings-note"><Link className="adm-link" href="/admin/system">상세 진단 및 수동 만료 처리</Link></p></details></>;
}
