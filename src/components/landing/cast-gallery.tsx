"use client";

import Image from "next/image";
import { useRef, useState } from "react";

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
    <Image fill draggable={false} sizes="(max-width: 640px) 60vw, 270px" alt="" src={profile.portrait}
      style={profile.temporary ? {filter:"grayscale(1) brightness(.68)", transform:"scale(1.3) translateX("+((index%5)-2)*4+"%) scaleX("+(index%2?-1:1)+")"} : undefined} />
    <small data-portrait={!profile.temporary}>{String(index+1).padStart(2,"0")}</small>
    {profile.temporary && <b className="nazir-hero-copy">{profile.role}</b>}
  </span>;
}

export function CastGallery({ profiles }: { profiles: CastProfile[] }) {
  const [current, select] = useState(0);
  const drag = useRef<{x:number; y:number; id:number; time:number; axis:"x"|"y"|null; stride:number} | null>(null);
  const [offset, move] = useState(0);
  const count = profiles.length;
  const wrap = (n:number) => (n+count)%count;
  const active = profiles[current];
  if (!active) return null;

  return (
    <div className="nz-program-cast" role="group" aria-label="주연 배역"
      onKeyDown={e => {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          select(wrap(current + (e.key === "ArrowRight" ? 1 : -1)));
        }
      }}>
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
        {profiles.map((p,i)=>{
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
        {profiles.filter(p=>p.description).map(p=><div key={"reserve-"+p.id} aria-hidden="true" className="nz-reserve">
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
    </div>
  );
}
