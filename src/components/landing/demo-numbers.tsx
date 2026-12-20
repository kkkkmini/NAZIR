"use client";

import {useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";

const tracks=[
{title:"기회가 있다면",src:"/nazir/numbers/opportunity.mp3",duration:70},
{title:"꿈쟁이",src:"/nazir/numbers/number-03.mp3",duration:50},
{title:"그를 위한 기도",src:"/nazir/numbers/number-06.mp3",duration:50}
];
const stamp=(n:number)=>Math.floor(n/60)+":"+String(Math.floor(n%60)).padStart(2,"0");

const wrap=(n:number)=>((n%tracks.length)+tracks.length)%tracks.length;

function Disc({playing}:{playing:boolean}){
  return <span className="nz-disc" data-spin={playing} aria-hidden="true"><span/></span>;
}

function Transport({play,pause,prev}:{play?:boolean;pause?:boolean;prev?:boolean}){
  return <svg width="21" height="21" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
    {pause?<path d="M6 4h4v16H6zm8 0h4v16h-4z"/>:play?<path d="M6 3v18l15-9Z"/>:
      <path transform={prev?"translate(24 0) scale(-1 1)":undefined} d="M4 5v14l11-7zm12 0h3v14h-3z"/>}
  </svg>;
}

export function DemoNumbers(){
  const audio=useRef<HTMLAudioElement>(null);
  const panel=useRef<HTMLDivElement>(null);
  const [time,setTime]=useState(0);
  const [playing,setPlaying]=useState(false);
  const [error,setError]=useState(false);
  const [away,setAway]=useState(false);
  const [started,setStarted]=useState(false);
  const [slot,setSlot]=useState<HTMLElement|null>(null);
  const [position,setPosition]=useState(0);
  const index=wrap(position);
  const drag=useRef<{x:number;y:number;id:number;dx:number;start:number}|null>(null);
  const moved=useRef(false);
  const [offset,setOffset]=useState(0);
  const request=useRef(0);
  const song=tracks[index];
  const [duration,setDuration]=useState(70);

  useEffect(()=>{
    const node=audio.current!;
    const photo=document.querySelector<HTMLElement>(".nz-program-synopsis > div");
    const reduce=matchMedia("(prefers-reduced-motion: reduce)");
    let frame=0;
    function updatePhoto(){
      frame=0;
      if(!photo)return;
      if(reduce.matches){photo.style.removeProperty("clip-path");return;}
      const {top,height}=photo.getBoundingClientRect();
      const progress=Math.max(0,Math.min(1,(innerHeight-top)/((innerHeight+height)*.48)));
      photo.style.clipPath="inset(0 "+(12*(1-progress))+"%)";
    }
    function schedule(){if(!frame)frame=requestAnimationFrame(updatePhoto);}
    if(!CSS.supports("animation-timeline:view()")||!CSS.supports("animation-range:entry 0% cover 48%")){
      schedule();
      window.addEventListener("scroll",schedule,{passive:true});
      window.addEventListener("resize",schedule);
      reduce.addEventListener("change",schedule);
    }
    const observer=new IntersectionObserver(([entry])=>setAway(!entry.isIntersecting),{rootMargin:"0px 0px -100px"});
    observer.observe(panel.current!);
    let timer:number|undefined;
    function fade(){
      if(node.paused)return;
      clearInterval(timer);
      let tick=0;
      timer=window.setInterval(()=>{
        tick++;
        try{node.volume=Math.max(0,1-tick/10);}catch{}
        if(tick>=10){
          clearInterval(timer);
          node.pause();
          node.volume=1;
        }
      },25);
    }
    window.addEventListener("nz:booking",fade);
    return ()=>{
      clearInterval(timer);
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll",schedule);
      window.removeEventListener("resize",schedule);
      reduce.removeEventListener("change",schedule);
      node.pause();
      window.removeEventListener("nz:booking",fade);
    };
  },[]);

  function play(){
    const node=audio.current!;
    const id=++request.current;
    setError(false);
    setSlot(document.getElementById("nz-audio-slot"));
    node.play().catch(e=>{if(id===request.current&&e.name!=="AbortError")setError(true);});
  }
  function toggle(){
    const node=audio.current!;
    if(!node.paused){node.pause();return;}
    if(node.ended)node.currentTime=0;
    play();
  }
  function change(step:number){
    const node=audio.current!;
    const resume=!node.paused;
    const next=tracks[wrap(position+step)];
    request.current++;
    node.pause();
    node.src=next.src;
    setPosition(position+step);
    setTime(0);
    setDuration(next.duration);
    setError(false);
    if(resume)play();
  }
  function seek(second:number){
    audio.current!.currentTime=second;
    setTime(second);
  }
  const label=playing?"일시정지":"재생";
  const mini=slot&&away&&started;
  return <>
    <audio ref={audio} src={tracks[0].src} preload="metadata"
      onPlaying={()=>{setPlaying(true);setStarted(true);}}
      onPause={()=>setPlaying(false)} onEnded={()=>{setStarted(false);setPlaying(false);}}
      onLoadedMetadata={e=>{if(Number.isFinite(e.currentTarget.duration))setDuration(e.currentTarget.duration);}}
      onError={()=>{setPlaying(false);setError(true);}} onTimeUpdate={e=>setTime(e.currentTarget.currentTime)}/>
    <div ref={panel} className="nz-music">
      <div className="nz-collection" role="group" aria-label="넘버 선택" data-drag={!!offset}
        onKeyDown={e=>{
          if(e.key==="ArrowLeft"||e.key==="ArrowRight"){
            e.preventDefault();
            change(e.key==="ArrowRight"?1:-1);
            e.currentTarget.focus();
          }
        }} tabIndex={0}
        onPointerDown={e=>{
          if(!e.isPrimary||e.button!==0)return;
          moved.current=false;
          drag.current={x:e.clientX,y:e.clientY,id:e.pointerId,dx:0,start:e.timeStamp};
          (e.target as HTMLElement).closest("button")?.setPointerCapture(e.pointerId);
          if(!(e.target as HTMLElement).closest("button"))e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={e=>{
          const d=drag.current;
          if(!d||d.id!==e.pointerId)return;
          const x=e.clientX-d.x,y=e.clientY-d.y;
          if(!moved.current){
            if(Math.max(Math.abs(x),Math.abs(y))<7)return;
            if(Math.abs(y)>Math.abs(x)){drag.current=null;moved.current=true;return;}
            moved.current=true;
            e.currentTarget.setPointerCapture(e.pointerId);
          }
          d.dx=x;
          const limit=e.currentTarget.clientWidth*.38;
          setOffset(Math.max(-limit,Math.min(limit,x)));
        }}
        onPointerCancel={()=>{drag.current=null;setOffset(0);}}
        onPointerUp={e=>{
          const d=drag.current;
          if(!d||d.id!==e.pointerId)return;
          drag.current=null;
          setOffset(0);
          if(Math.abs(d.dx)>Math.min(72,e.currentTarget.clientWidth*.14)||
            (Math.abs(d.dx)>22&&e.timeStamp-d.start<240))change(d.dx<0?1:-1);
        }}>
        <div className="nz-crate" style={{transform:"translateX("+offset+"px)"}}>
          {[-2,-1,0,1,2].map(step=>{
            const i=wrap(position+step);
            return <button key={position+step} type="button" className="nz-jacket" data-step={step} data-art={i}
              aria-hidden={Math.abs(step)>1} tabIndex={Math.abs(step)>1?-1:0}
              aria-label={tracks[i].title+(step?" 선택":" "+label)}
              onClick={e=>{if(e.detail&&moved.current)return; if(step)change(step);else toggle();}}>
              <span className="nz-pocket"><Disc playing={!step&&playing}/></span>
              <span className="nz-print"><span>{tracks[i].title}</span></span>
            </button>;
          })}
        </div>
      </div>
      <h3 className="nz-song-name" aria-live="polite"><span key={position}>{song.title}</span></h3>
      <div className="nz-deck">
        <div className="nz-progress">
          <span>{stamp(time)}</span>
          <label>
            <i style={{width:Math.min(100,time/duration*100)+"%"}}/>
            <input aria-label="재생 위치" aria-valuetext={stamp(time)} type="range" min={0} max={duration} step={.1} value={Math.min(duration,time)} onChange={e=>seek(Number(e.target.value))}/>
          </label>
          <span>{stamp(duration)}</span>
        </div>
        <div className="nz-transport nz-record-controls">
          <button aria-label="이전 곡" onClick={()=>change(-1)}><Transport prev/></button>
          <button aria-label={label} onClick={()=>toggle()}><Transport play pause={playing}/></button>
          <button aria-label="다음 곡" onClick={()=>change(1)}><Transport/></button>
        </div>
        {error&&<p role="alert">음원을 불러오지 못했어요. 다시 재생해 주세요.</p>}
        
      </div>
    </div>
    {mini && createPortal(<div className="nz-mini">
      <button onClick={()=>panel.current?.scrollIntoView({behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth",block:"center"})}>
        <Disc playing={playing}/>{song.title}
      </button>
      <button aria-label={label} onClick={()=>toggle()}><Transport play pause={playing}/></button>
      <button aria-label="음악 닫기" onClick={()=>{audio.current?.pause();seek(0);setStarted(false);}}>×</button>
      <i style={{width:time/duration*100+"%"}}/>
    </div>,slot)}
  </>;
}
