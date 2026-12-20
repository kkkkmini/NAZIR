"use client";

import Image from "next/image";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";

interface CastProfile {
  id: string;
  role: string;
  name: string;
  portrait: string;
  temporary: boolean;
  description?: string;
}

function Artwork({ profile, index }: { profile: CastProfile; index: number }) {
  return <span aria-hidden="true" className="nz-program-art relative block overflow-hidden" data-art={index}>
    <Image fill sizes="(max-width: 640px) 60vw, 270px" alt="" src={profile.portrait}
      style={profile.temporary ? {filter:"grayscale(1) brightness(.68)", transform:"scale(1.3) translateX("+((index%5)-2)*4+"%) scaleX("+(index%2?-1:1)+")"} : undefined} />
    {profile.temporary && <><small>{String(index+1).padStart(2,"0")}</small><b className="nazir-hero-copy">{profile.role}</b></>}
  </span>;
}

export function CastGallery({ profiles }: { profiles: CastProfile[] }) {
  const roles = profiles.filter(p => !p.id.startsWith("ensemble-"));
  const ensemble = profiles.filter(p => p.id.startsWith("ensemble-"));
  const [current, select] = useState(0);
  const [grid, expand] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const drag = useRef<{x:number; y:number; id:number; time:number; axis:"x"|"y"|null; stride:number} | null>(null);
  const [offset, move] = useState(0);
  const count = roles.length;
  const wrap = (n:number) => (n+count)%count;
  const active = roles[current];
  if (!active) return null;

  function switchView(index:number) {
    const host = root.current;
    if (!host) return;
    const selector = '[data-art="'+index+'"]';
    const before = host.querySelector(selector)?.getBoundingClientRect();
    const top = host.getBoundingClientRect().top;
    flushSync(() => { select(index); expand(!grid); move(0); });
    const target = host.querySelector<HTMLElement>(selector);
    if (!target) return;
    const focus = target.closest("button") ?? host.querySelector<HTMLElement>("[data-stage]");
    focus?.focus({preventScroll:true});
    const rect = target.getBoundingClientRect();
    const desired = Math.max(64, Math.min(top, window.innerHeight-rect.height-180));
    if (grid || rect.bottom > window.innerHeight-90 || rect.top < 60) {
      const y = grid ? host.getBoundingClientRect().top-desired : rect.top-(window.innerHeight-rect.height)/2;
      window.scrollBy({top:y, behavior:"instant"});
    }
    const after = target.getBoundingClientRect();
    if (before && after.width && target.animate && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      target.animate([
        {transform:"translate("+(before.left-after.left)+"px,"+(before.top-after.top)+"px) scale("+before.width/after.width+")",zIndex:3},
        {transform:"none",zIndex:3}
      ],{duration:420,easing:"cubic-bezier(.2,.75,.25,1)"});
    }
  }

  return <>
    <div ref={root} className="nz-program-cast" role="group" aria-label="등장인물"
      onKeyDown={e=>{
        if(grid && e.key==="Escape") switchView(current);
        if(!grid && ["ArrowLeft","ArrowRight"].includes(e.key)){
          e.preventDefault(); select(wrap(current+(e.key==="ArrowRight"?1:-1)));
        }
      }}>
      {grid ? <>
        <button className="nz-program-toggle" onClick={()=>switchView(current)}>화보로 돌아가기 ↑</button>
        <div className="nz-program-grid">
          {roles.map((p,i)=><button key={p.id} onClick={()=>switchView(i)} aria-pressed={i===current}>
            <Artwork profile={p} index={i}/>
            <strong>{p.role}</strong><span>{p.name}</span>
          </button>)}
        </div>
      </> : <>
        <div data-stage="" tabIndex={0} role="group" aria-label="좌우로 넘기거나 방향키로 배역 선택" className="nz-program-stage"
          onPointerDown={e=>{
            if(!e.isPrimary || e.button!==0 || drag.current) return;
            const stride=e.currentTarget.getBoundingClientRect().height*.8*1.08;
            drag.current={x:e.clientX,y:e.clientY,id:e.pointerId,time:e.timeStamp,axis:null,stride};
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={e=>{
            const d=drag.current;
            if(!d || d.id!==e.pointerId || d.axis==="y") return;
            const dx=e.clientX-d.x, dy=e.clientY-d.y;
            if(!d.axis){
              if(Math.max(Math.abs(dx),Math.abs(dy))<7) return;
              d.axis=Math.abs(dx)>Math.abs(dy)*1.08?"x":"y";
            }
            if(d.axis==="x") move(Math.max(-1,Math.min(1,dx/d.stride)));
          }}
          onPointerCancel={()=>{drag.current=null;move(0);}}
          onLostPointerCapture={e=>{if(drag.current?.id===e.pointerId){drag.current=null;move(0);}}}
          onPointerUp={e=>{
            const d=drag.current;
            if(!d || d.id!==e.pointerId) return;
            const dx=e.clientX-d.x, dy=e.clientY-d.y;
            const box=e.currentTarget.getBoundingClientRect();
            const side=e.clientX-box.left-box.width/2;
            const flick=Math.abs(dx)>14 && Math.abs(dx)/Math.max(1,e.timeStamp-d.time)>.32;
            if(d.axis!=="y" && (d.axis==="x" || Math.abs(dx)>Math.abs(dy)*1.08) &&
               (Math.abs(dx)>d.stride*.17 || flick)) select(wrap(current-Math.sign(dx)));
            else if(Math.hypot(dx,dy)<6 && Math.abs(side)>box.height*.4) select(wrap(current+Math.sign(side)));
            drag.current=null;move(0);
          }}>
          {roles.map((p,i)=>{
            const step=wrap(i-current+Math.floor(count/2))-Math.floor(count/2);
            if(Math.abs(step)>2) return null;
            const distance=Math.min(1,Math.abs(step+offset));
            return <div key={p.id} className="nz-program-slide" aria-hidden style={{
              transform:"translateX("+(step+offset)*108+"%) scale("+(1-distance*.12)+")",
              opacity:1-distance*.57, transition:offset?"none":undefined
            }}><Artwork profile={p} index={i}/></div>;
          })}
        </div>
        <div aria-live="polite" className="nz-program-bio">
          {roles.filter(p=>p.description).map(p=><div key={"reserve-"+p.id} aria-hidden="true" className="nz-reserve">
            <h3 className="nazir-hero-copy">{p.role}</h3><p>{p.name}</p><p>{p.description}</p>
          </div>)}
          <div key={active.id}>
            <h3 className="nazir-hero-copy">{active.role}</h3>
            <p>{active.name}</p>
            {active.description && <p>{active.description}</p>}
          </div>
        </div>
        <div className="nz-program-controls">
          <button aria-label="이전 배역" onClick={()=>select(wrap(current-1))}>←</button>
          <span>{String(current+1).padStart(2,"0")}</span>
          <i><b style={{width:100/count+"%",transform:"translateX("+current*100+"%)"}}/></i>
          <span>{count}</span>
          <button aria-label="다음 배역" onClick={()=>select(wrap(current+1))}>→</button>
        </div>
        <button className="nz-program-toggle" onClick={()=>switchView(current)}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden><path d="M1 1h5v5H1zM10 1h5v5h-5zM1 10h5v5H1zM10 10h5v5h-5z"/></svg>
          전체 배역 보기
        </button>
      </>}
    </div>
    <section className="nz-program-ensemble">
      <h3 className="nazir-hero-copy">Ensemble</h3>
      <ul>{ensemble.map(p=><li key={p.id}>{!p.temporary && <Image src={p.portrait} alt="" width={72} height={96}/>}{p.name}</li>)}</ul>
    </section>
  </>;
}
