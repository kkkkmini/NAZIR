/** Public, non-interactive shell placeholder: never renders user identity or authenticated data. */
export function ConsoleLoading(){
 return <div className="adm-shell adm-console-loading" role="status" aria-label="운영 콘솔을 불러오는 중" aria-busy="true">
  <aside className="adm-sidebar adm-console-loadingSide" aria-hidden="true">
   <div className="adm-brand"><span className="adm-wordmark">NAZIR</span><small>관리자</small></div>
   <div className="adm-console-loadingNav">{[80,70,105,76].map((width,i)=><div key={i}><span className="adm-skeleton"/><span className="adm-skeleton" style={{width}}/></div>)}</div>
   <div className="adm-console-loadingProfile"><span className="adm-skeleton"/><div><span className="adm-skeleton"/><span className="adm-skeleton"/></div></div>
  </aside>
  <div className="adm-main" aria-hidden="true"><header className="adm-topbar"><span className="adm-skeleton" style={{width:88,height:12}}/></header><div className="adm-console-loadingBody"><span className="adm-loadingSpinner"/></div></div>
 </div>;
}
