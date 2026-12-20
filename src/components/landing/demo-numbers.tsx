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

// Listening draft. Seconds are relative to each edited preview, not the full number.
type Cue = [number,string];
const cues:Cue[][]=[
  [
    [3.7,"산다는 게 다 이런 거라고"],[6.4,"인생이란 게 원래 다 이렇게"],[9.6,"돌아가는 거라고"],
    [13.1,"말하는 세상이 참"],[16.9,"싫었었는데"],
    [30.9,"생각한 것관 다를 거야"],[33.6,"현실의 벽이란"],[35.3,"원래 이상적인 것관"],[37.7,"거리가 있다고"],
    [40.1,"말하는 세상에서"],[43.3,"살아가는 우리"],[46.1,"조금 전 난 꿈에서"],[48.3,"어릴 적 내가 쓴"],
    [50.1,"일기장을 봤어"],[52.7,"그곳에 적힌 바라던 미래와 나"],[57.9,"조금 많이 달랐지"],[62.2,"아 —"],[67.6,"지금"]
  ],
  [
    ...[1.8,9.1,16.5,23.8].flatMap((t):Cue[]=>[
      [t,"나는 이제 꿈쟁이"],[t+1.8,"질투하는 질투쟁이"],[t+3.65,"노력하는 멋쟁이"],[t+5.5,"따라 하는 따라쟁이"]
    ]),
    [31.8,"하늘이 높았었던 우리가"],[35.5,"처음 만났던 그날로부터"],[39.3,"쓰여진 아름다운 이야기"],[46.3,"긴 밤을 보내며"]
  ],
  [[0,"섭리 가운데"],[2.4,"그가 돌아가게 하소서"],[7.8,"오 주여"],[15.7,"오 주여"],[23.5,"오 주여"],[31.3,"오 주여"],[39,"오 주여"]]
];

function Lyrics({track,time,seek}:{track:number;time:number;seek:(t:number)=>void}){
  const lines=cues[track];
  const current=lines.reduce((at,[start],i)=>time>=start?i:at,0);
  return <div className="nz-lyrics" aria-label="미리듣기 가사" role="group">
    {lines.map(([start,line],i)=>{
      const distance=i-current;
      return <button key={i} type="button" aria-hidden={Math.abs(distance)>1} tabIndex={Math.abs(distance)>1?-1:0}
        aria-current={distance===0} aria-label={line+" "+stamp(start)} onClick={()=>seek(start)}
        style={{transform:"translateY("+distance*100+"%) scale("+(distance===0?1:.78)+")",
          opacity:distance===0?1:Math.abs(distance)===1 ? .5 : 0,pointerEvents:Math.abs(distance)>1?"none":"auto"}}>{line}</button>;
    })}
  </div>;
}

function Groove({time,duration,seek}:{time:number;duration:number;seek:(t:number)=>void}){
  const fraction=Math.max(0,Math.min(1,time/duration));
  const angle=(fraction-.5)*Math.PI;
  function scrub(e:React.PointerEvent<SVGSVGElement>){
    const rect=e.currentTarget.getBoundingClientRect();
    const a=Math.atan2(e.clientY-rect.top-rect.height/2,Math.max(0,e.clientX-rect.left-rect.width/2));
    seek(duration*(a/Math.PI+.5));
  }
  return <svg className="nz-groove" viewBox="0 0 100 100" role="slider" tabIndex={0} aria-label="재생 위치"
    aria-valuemin={0} aria-valuemax={duration} aria-valuenow={Math.min(duration,time)} aria-valuetext={stamp(time)}
    onPointerDown={e=>{if(e.button!==0||!e.isPrimary)return;e.stopPropagation();e.currentTarget.setPointerCapture(e.pointerId);scrub(e);}}
    onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))scrub(e);}}
    onKeyDown={e=>{
      const seconds:Record<string,number>={ArrowLeft:time-5,ArrowDown:time-5,ArrowRight:time+5,ArrowUp:time+5,Home:0,End:duration};
      if(Object.prototype.hasOwnProperty.call(seconds,e.key)){e.preventDefault();e.stopPropagation();seek(Math.min(duration,Math.max(0,seconds[e.key])));}
    }}>
    <path d="M50 5A45 45 0 0 1 50 95" stroke="#fff" strokeWidth="1.6"/>
    <path d="M50 5A45 45 0 0 1 50 95" pathLength="1" stroke="#161619" strokeWidth="1.6" strokeDasharray={fraction+" 1"}/>
    <circle cx={50+45*Math.cos(angle)} cy={50+45*Math.sin(angle)} r="2.5" fill="#171719" stroke="white" strokeWidth=".65"/>
    <path d="M50 5A45 45 0 0 1 50 95" stroke="transparent" strokeWidth="17" pointerEvents="stroke"/>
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
    if(!audio.current)return;
    audio.current.currentTime=second;
    setTime(second);
  }
  const pull=Math.min(1,Math.abs(offset)/65);
  const label=playing?"일시정지":"재생";
  const mini=slot&&away&&started;
  return <>
    <audio ref={audio} src={tracks[0].src} preload="metadata"
      onPlaying={()=>{setPlaying(true);setStarted(true);}}
      onPause={()=>setPlaying(false)} onEnded={()=>{setStarted(false);setPlaying(false);}}
      onLoadedMetadata={e=>{if(Number.isFinite(e.currentTarget.duration))setDuration(e.currentTarget.duration);}}
      onError={()=>{setPlaying(false);setError(true);}} onTimeUpdate={e=>setTime(e.currentTarget.currentTime)}/>
    <div ref={panel} className="nz-music">
      <div className="nz-collection" role="group" aria-label="넘버 선택" data-drag={!!offset} data-playing={playing}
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
        <div className="nz-crate" style={{transform:"translateX("+offset*.14+"px)"}}>
          {[-2,-1,0,1,2].map(step=>{
            const i=wrap(position+step);
            const active=step===0;
            return <div key={position+step} className="nz-jacket" data-step={step} data-art={i}
              aria-hidden={Math.abs(step)>1}>
              <div className="nz-pocket" style={active&&offset?{transform:"translateX("+((playing?92:82)*(1-pull))+"%)"}:undefined}>
                <Disc playing={active&&playing}/>
                {active&&<>
                  <button type="button" className="nz-hub" aria-label={label}
                    onClick={e=>{if(!e.detail||!moved.current)toggle();}}><Transport play pause={playing}/></button>
                  <Groove time={time} duration={duration} seek={seek}/>
                </>}
              </div>
              <button type="button" className="nz-print" tabIndex={Math.abs(step)>1?-1:0}
                aria-label={tracks[i].title+(step?" 선택":" "+label)}
                onClick={e=>{if(e.detail&&moved.current)return;if(step)change(step);else toggle();}}>
                <span>{tracks[i].title}</span>
              </button>
            </div>;
          })}
        </div>
      </div>
      <div className="nz-song-name">
        <h3 key={position} aria-live="polite">{song.title}</h3>
        <span>{stamp(time)} <i>/</i> {stamp(duration)}</span>
      </div>
      <Lyrics key={position} time={time} track={index} seek={seek}/>
      {error&&<p role="alert">음원을 불러오지 못했어요. 다시 재생해 주세요.</p>}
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
