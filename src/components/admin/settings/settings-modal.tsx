"use client";
import {Suspense,useEffect,useRef,useState} from "react";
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
const TABS: {id:SettingsTab;label:string;superOnly?:boolean}[]=[
 {id:"account",label:"내 계정"},{id:"admins",label:"관리자 관리"},
 {id:"audit",label:"작업 기록",superOnly:true},{id:"backup",label:"데이터 백업",superOnly:true},{id:"health",label:"서비스 상태",superOnly:true}
];
const roleLabel=(role:string)=>role==="SUPER_ADMIN"?"최고 관리자":"일반 관리자";
const minute=(iso:string|null)=>iso?formatDateTime(iso).slice(5):"로그인 기록 없음";
export function SettingsModal({initial,onClose}:{initial:SettingsTab;onClose:()=>void}){
 const {me}=useAdminSession();
 const [tab,setTab]=useState(initial);
 const ref=useRef<HTMLDialogElement>(null);
 const tabs=TABS.filter(t=>!t.superOnly||me.role==="SUPER_ADMIN");
 const selected=tabs.find(t=>t.id===tab)??tabs[0];
 useEffect(()=>{const dialog=ref.current;if(dialog&&!dialog.open)dialog.showModal();return()=>{if(dialog?.open)dialog.close();};},[]);
 return <dialog ref={ref} className="adm-settings-dialog" aria-labelledby="settings-modal-title" onCancel={e=>{e.preventDefault();onClose();}} onClick={e=>{if(e.target===e.currentTarget)onClose();}}>
  <header className="adm-settings-header"><h2 id="settings-modal-title">설정</h2><button className="adm-settings-close" type="button" aria-label="설정 닫기" onClick={onClose}>×</button></header>
  <div className="adm-settings-layout">
   <nav className="adm-settings-tabs" aria-label="설정 메뉴">{tabs.map(t=><button key={t.id} type="button" aria-current={selected.id===t.id?"page":undefined} onClick={()=>setTab(t.id)}>{t.label}</button>)}</nav>
   <div className="adm-settings-pane" data-settings-tab={selected.id}><SettingsPane tab={selected.id}/></div>
  </div>
 </dialog>;
}
export function SettingsPane({tab}:{tab:SettingsTab}){
 const {me}=useAdminSession();
 if((tab==="audit"||tab==="backup"||tab==="health")&&me.role!=="SUPER_ADMIN")return <p>최고 관리자만 조회할 수 있습니다.</p>;
 return <>{tab!=="audit"&&<div className="adm-settings-sectionHead"><h3>{TABS.find(t=>t.id===tab)?.label}</h3></div>}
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
  <h4>{draft.id?"관리자 정보 수정":"관리자 추가"}</h4><p className="adm-settings-note">{self?"이름과 전화번호를 수정할 수 있습니다. 이메일은 로그인 계정으로 유지됩니다.":"권한 또는 활성 상태를 변경하면 기존 로그인 세션이 종료됩니다."}</p>
  <label>이름<input className="adm-input" required maxLength={100} value={draft.name} onChange={e=>setDraft(x=>({...x,name:e.target.value}))}/></label>
  <label>이메일<input className="adm-input" required type="email" disabled={self} value={draft.email} onChange={e=>setDraft(x=>({...x,email:e.target.value}))}/></label>
  <label>전화번호<input className="adm-input" required type="tel" placeholder="010-0000-0000" value={draft.phone} onChange={e=>setDraft(x=>({...x,phone:e.target.value}))}/></label>
  {!self&&<><label>권한<select className="adm-input" value={draft.role} onChange={e=>setDraft(x=>({...x,role:e.target.value==="SUPER_ADMIN"?"SUPER_ADMIN":"STAFF"}))}><option value="STAFF">일반 관리자</option><option value="SUPER_ADMIN">최고 관리자</option></select></label>{draft.id&&<label><input type="checkbox" checked={draft.active} onChange={e=>setDraft(x=>({...x,active:e.target.checked}))}/> 계정 활성화</label>}</>}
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
function DirectoryPane(){
 const {me,refreshProfile}=useAdminSession(),d=useSettingsDirectory(),[query,setQuery]=useState(""),[draft,setDraft]=useState<AccountDraft|null>(null);
 if(d.status==="error")return <ErrorState error={d.error} onRetry={d.reload}/>;
 if(d.status==="loading"||!d.data)return <LoadingRows/>;
 const canEdit=me.role==="SUPER_ADMIN"&&d.data.managed;
 if(draft&&canEdit)return <AccountEditor draft={draft} self={draft.id===me.id} onClose={()=>setDraft(null)} onSaved={()=>{if(draft.id===me.id)void refreshProfile?.();setDraft(null);d.reload();}}/>;
 const rows=d.data.items.filter(a=>(a.name+" "+(a.email??"")).toLowerCase().includes(query.trim().toLowerCase()));
 return <><div className="adm-settings-sectionHead"><span className="muted">관리자 {d.data.items.length}명 · 활성 {d.data.items.filter(a=>a.active).length}명</span>{canEdit&&<button className="adm-btn adm-btn-primary" type="button" onClick={()=>setDraft({id:null,name:"",email:"",phone:"",role:"STAFF",active:true})}>관리자 추가</button>}<button className="adm-btn adm-btn-sm" type="button" onClick={d.reload}>새로고침</button></div>
 {canEdit&&!d.data.emailReady&&<p className="adm-settings-notice">관리자 등록은 가능하지만 신규 계정 이메일 발송은 아직 설정되지 않았습니다. 발송 설정 후 로그인할 수 있습니다.</p>}<input className="adm-input adm-settings-search" aria-label="관리자 검색" placeholder="관리자 검색" value={query} onChange={e=>setQuery(e.target.value)}/>
 <div className="adm-settings-accountTable"><table><thead><tr><th>관리자</th><th>권한</th><th>상태 / 최근 로그인</th>{canEdit&&<th/>}</tr></thead><tbody>{rows.map(a=><tr key={a.id}><td><strong>{a.name}{a.id===me.id?" (나)":""}</strong>{a.email&&<small>{a.email}</small>}{a.phone&&<small>{a.phone}</small>}</td><td>{roleLabel(a.role)}</td><td><span className={a.active?"adm-settings-active":"adm-settings-inactive"}>{!a.active?"비활성":a.managed&&!d.data?.emailReady?"로그인 설정 대기":"활성"}</span><small>{minute(a.lastLoginAt)}</small></td>{canEdit&&<td>{(a.managed||a.id===me.id)&&<button type="button" className="adm-btn adm-btn-sm" onClick={()=>setDraft(editDraft(a))}>수정</button>}</td>}</tr>)}</tbody></table></div>
 {rows.length===0&&<p className="adm-settings-note">검색 결과가 없습니다.</p>}
 {me.role==="SUPER_ADMIN"&&!canEdit&&<p className="adm-settings-note">현재 환경에서는 관리자 계정 변경이 비활성화되어 있습니다.</p>}</>;
}
type CashStatus={asOf:string;mirror:{pending:number;processing:number;sent:number;retry:number;dead:number}};
export function BackupPane(){
 const {me}=useAdminSession();
 const r=useAsync(signal=>me.role==="SUPER_ADMIN"?adminClient().request<CashStatus>("/admin/manual-transfer/backup-status",{signal}):Promise.resolve(null),[me.role]);
 if(me.role!=="SUPER_ADMIN")return <p>최고 관리자만 조회할 수 있습니다.</p>;
 return <><div className="adm-settings-sectionHead"><h4>Google Sheets · 비상 운영 백업</h4><button className="adm-btn adm-btn-sm" type="button" onClick={r.reload}>새로고침</button></div>
 <p className="adm-settings-note">외부 문서 연결 및 독립 백업은 검증되지 않았습니다. 아래 수치는 DB 전송 대기열 기록이며 실제 Google Sheets 저장 성공을 보장하지 않습니다.</p>
 {r.status==="error"?<ErrorState error={r.error} onRetry={r.reload}/>:r.status==="loading"||!r.data?<LoadingRows/>:<Rows rows={[["조회 기준",formatDateTime(r.data.asOf)],["외부 연결","미검증"],["마지막 외부 동기화","확인 불가"],["전송 기록",r.data.mirror.sent+"건"],["대기 / 처리 중",(r.data.mirror.pending+r.data.mirror.processing)+"건"],["재시도 / 실패",(r.data.mirror.retry+r.data.mirror.dead)+"건"],["일별 독립 백업","미검증"]]}/>}</>;
}
type Health={asOf:string;orderMismatch:number;holdMismatch:number;ticketMismatch:number;quotaMismatch:number;missingHistory:number;jobs:{job:string;startedAt:string;finishedAt:string|null;outcome:string|null}[]};
function HealthPane(){
 const {me}=useAdminSession(),h=useAsync(signal=>me.role==="SUPER_ADMIN"?adminClient().request<Health>("/admin/manual-transfer/health",{signal}):Promise.resolve(null),[me.role]);
 if(h.status==="error")return <ErrorState error={h.error} onRetry={h.reload}/>;
 if(h.status==="loading"||!h.data)return <LoadingRows/>;
 const data=h.data;const job=(id:string)=>{const j=data.jobs.find(x=>x.job===id);return j?.outcome==="SUCCESS"?"최근 실행 성공":j?.outcome==="FAILED"?"최근 실행 실패":j?"종료 기록 없음":"실행 기록 없음";};
 return <><div className="adm-settings-sectionHead"><h4>최근 확인 결과</h4><button className="adm-btn adm-btn-sm" type="button" onClick={h.reload}>새로고침</button></div>
 <Rows rows={[["DB 조회","성공"],["좌석 자동 만료",job("expire-orders")],["Sheets 전송 작업",job("deliver-outbox")],["카카오 로그인","별도 확인 필요"],["관리자 이메일 인증","별도 확인 필요"]]}/>
 <p className="adm-settings-note">기준 {formatDateTime(data.asOf)} · 최근 실행 결과이며 현재 서비스 전체의 정상 작동을 보장하지 않습니다.</p>
 <details><summary>기술 진단</summary><Rows rows={[["주문 좌석·금액 불일치",data.orderMismatch],["점유 상태 불일치",data.holdMismatch],["티켓 소유권 불일치",data.ticketMismatch],["좌석 수량 불일치",data.quotaMismatch],["Outbox 이력 누락",data.missingHistory]]}/><p className="adm-settings-note"><Link className="adm-link" href="/admin/system">상세 진단 및 수동 만료 처리</Link></p></details></>;
}
