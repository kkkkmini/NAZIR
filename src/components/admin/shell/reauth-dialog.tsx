"use client";
import {useEffect,useRef,useState} from "react";
import {adminClient} from "../api/client";
import {describeError} from "../model/errors";

export function ReauthDialog({onFinish}:{onFinish:(ok:boolean)=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  const lock=useRef(false);
  const [sent,setSent]=useState(false),[code,setCode]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
  useEffect(()=>{const d=dialog.current;d?.showModal();return ()=>{if(d?.open)d.close();};},[]);
  async function submit(action:"send"|"verify"){
    if(lock.current)return;lock.current=true;setBusy(true);setError("");
    try{
      await adminClient().request("/admin/auth/reauth",{method:"POST",body:action==="send"?{action}:{action,code},skipSessionCheck:true});
      if(action==="send"){setSent(true);setCode("");}else onFinish(true);
    }catch(e){setError(describeError(e));}finally{lock.current=false;setBusy(false);}
  }
  return <dialog ref={dialog} aria-labelledby="adm-reauth-title" onCancel={e=>{e.preventDefault();if(!lock.current)onFinish(false);}}
    className="adm-settings-dialog" style={{width:"min(440px, calc(100% - 32px))",height:"auto",maxHeight:"calc(100% - 32px)",padding:24,borderRadius:16,overflow:"auto"}}>
    <form className="adm-stack" onSubmit={e=>{e.preventDefault();void submit(sent?"verify":"send");}}>
      <h2 id="adm-reauth-title" style={{margin:0,fontSize:21}}>본인 확인이 필요합니다</h2>
      <p className="muted" style={{margin:0}}>안전한 업무 처리를 위해 등록된 이메일로 인증해 주세요. 인증 후 기존 업무를 계속할 수 있습니다.</p>
      {sent&&<div className="adm-field"><label htmlFor="adm-reauth-code">이메일 인증번호</label><input id="adm-reauth-code" className="adm-input mono" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} disabled={busy} onChange={e=>setCode(e.target.value.replace(/\D/g,"").slice(0,6))}/><span className="adm-hint">6자리 인증번호 · 5분간 유효</span></div>}
      {error&&<p className="adm-settings-saveError" role="alert">{error}</p>}
      <button type="submit" className="adm-btn adm-btn-primary" disabled={busy||(sent&&code.length!==6)}>{busy?"확인 중…":sent?"인증하고 계속":"인증번호 받기"}</button>
      <div className="adm-row" style={{justifyContent:"space-between"}}>
        <button type="button" className="adm-btn" disabled={busy} onClick={()=>onFinish(false)}>취소</button>
        {sent&&<button type="button" className="adm-btn adm-btn-ghost" disabled={busy} onClick={()=>void submit("send")}>인증번호 다시 받기</button>}
      </div>
    </form>
  </dialog>;
}
