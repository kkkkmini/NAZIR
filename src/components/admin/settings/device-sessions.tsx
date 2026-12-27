"use client";
import {useRef,useState} from "react";
import {adminClient} from "../api/client";
import {describeError} from "../model/errors";
import {formatDateTime} from "../model/format";
import {useAsync} from "../ui/hooks";
import {ErrorState,LoadingRows} from "../ui/primitives";
type Device={id:string;device:string;current:boolean;remembered:boolean;lastUsedAt:string;expiresAt:string};
const sessionApi="/admin/auth/sessions";
export function DeviceSessions(){
  const data=useAsync(signal=>adminClient().request<{items:Device[]}>(sessionApi,{signal}),[]);
  const [confirm,setConfirm]=useState<{id:string|null;label:string}|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const lock=useRef(false);
  async function revoke(){
    if(!confirm||lock.current)return;lock.current=true;setBusy(true);setError("");setNotice("");
    try{
      const result=await adminClient().request<{revoked:number}>(sessionApi,{method:"POST",body:{sessionId:confirm.id}});
      setNotice(result.revoked?"로그아웃 처리되었습니다.":"이미 종료된 세션입니다.");setConfirm(null);data.reload();
    }catch(e){setError(describeError(e));}finally{lock.current=false;setBusy(false);}
  }
  return <section style={{marginTop:28,borderTop:"1px solid var(--adm-border, #e4e4e7)",paddingTop:20}}>
    <div className="adm-settings-sectionHead"><h4 style={{margin:0}}>접속 기기</h4><button className="adm-btn adm-btn-ghost" type="button" disabled={busy} onClick={()=>data.reload()}>새로고침</button></div>
    {data.status==="loading"?<LoadingRows/>:data.status==="error"?<ErrorState error={data.error} onRetry={data.reload}/>:<>
      <div className="adm-stack" style={{gap:0}}>
        {(data.data?.items??[]).map(d=><div key={d.id} style={{display:"flex",alignItems:"center",gap:12,justifyContent:"space-between",padding:"14px 0",borderBottom:"1px solid var(--adm-border, #e4e4e7)"}}>
          <span style={{display:"block",minWidth:0}}><strong>{d.device}</strong>{d.current&&<span className="adm-hint" style={{marginLeft:8}}>현재 기기</span>}
            <small className="muted" style={{display:"block",marginTop:4}}>마지막 접속: {formatDateTime(d.lastUsedAt)}</small>
            <small className="muted" style={{display:"block"}}>{d.remembered?"로그인 유지 · ":""}만료: {formatDateTime(d.expiresAt)}</small></span>
          {!d.current&&<button type="button" className="adm-btn" disabled={busy||!!confirm} onClick={()=>setConfirm({id:d.id,label:d.device})}>로그아웃</button>}
        </div>)}
      </div>
      <button className="adm-btn adm-btn-danger" type="button" style={{marginTop:14}} disabled={busy||!!confirm||!data.data?.items.some(d=>!d.current)} onClick={()=>setConfirm({id:null,label:"다른 모든 기기"})}>다른 모든 기기 로그아웃</button>
    </>}
    {confirm&&<div className="adm-stack" style={{marginTop:12}} role="group" aria-label="로그아웃 확인"><p style={{margin:0}}>{confirm.label}에서 로그아웃할까요?</p><div className="adm-row"><button type="button" className="adm-btn" disabled={busy} onClick={()=>{setConfirm(null);setError("");}}>취소</button><button type="button" className="adm-btn adm-btn-danger" disabled={busy} onClick={()=>void revoke()}>{busy?"처리 중…":"로그아웃"}</button></div></div>}
    {notice&&<p role="status" className="adm-hint">{notice}</p>}{error&&<p role="alert" className="adm-settings-saveError">{error}</p>}
  </section>;
}
