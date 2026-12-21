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
  const label=useRef<HTMLSpanElement>(null);
  useEffect(()=>{
    const motion=label.current?.getAnimations?.()[0];
    if(!motion)return;
    const from=motion.playbackRate;
    const start=performance.now();
    let frame=0;
    function ramp(now:number){
      if(!motion)return;
      const t=Math.min(1,Math.max(0,now-start)/(playing?420:650));
      motion.updatePlaybackRate(from+((playing?1:0)-from)*t*(2-t));
      if(t<1)frame=requestAnimationFrame(ramp);
    }
    frame=requestAnimationFrame(ramp);
    return ()=>cancelAnimationFrame(frame);
  },[playing]);
  return <span className="nz-disc" aria-hidden="true"><span ref={label}/></span>;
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
  const current=lines.reduce((at,[start],i)=>time>=start?i:at,-1);
  return <div className="nz-lyrics" aria-label="미리듣기 가사" role="group">
    {lines.map(([start,line],i)=>{
      const distance=i-current;
      return <button key={i} type="button" aria-hidden={Math.abs(distance)>1} tabIndex={Math.abs(distance)>1?-1:0}
        aria-current={distance===0} aria-label={line+" "+stamp(start)} onClick={()=>seek(start)}
        style={{transform:"translateY("+distance*100+"%)",
          opacity:distance===0?1:Math.abs(distance)===1 ? .24 : 0,pointerEvents:Math.abs(distance)>1?"none":"auto"}}>{line}</button>;
    })}
  </div>;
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
  const positionRef=useRef(0);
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

  useEffect(()=>{
    if(!playing)return;
    let frame=0;
    let last=-1;
    const sync=()=>{
      const node=audio.current;
      if(!node)return;
      const now=node.currentTime;
      if(Math.abs(now-last)>=.04){last=now;setTime(now);}
      frame=requestAnimationFrame(sync);
    };
    frame=requestAnimationFrame(sync);
    return ()=>cancelAnimationFrame(frame);
  },[playing,position]);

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
    const nextPosition=positionRef.current+step;
    positionRef.current=nextPosition;
    const next=tracks[wrap(nextPosition)];
    request.current++;
    node.pause();
    node.src=next.src;
    setPosition(nextPosition);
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
  const progress=Math.min(1,Math.abs(offset));
  const direction=offset<0?1:-1;
  const pose=(step:number)=>{
    const n=Math.max(-2,Math.min(2,step));
    return {x:n===0?-34:n*143-(Math.abs(n)===2?Math.sign(n)*41:0),scale:n===0?1:Math.abs(n)===1?.74:.65,angle:n===0?0:Math.sign(n)*3,opacity:n===0?1:Math.abs(n)===1?.54:0};
  };
  const label=playing?"일시정지":"재생";
  const mini=slot&&away&&started;
  return <>
    <audio ref={audio} src={tracks[0].src} preload="metadata"
      onPlaying={()=>{setPlaying(true);setStarted(true);}}
      onPause={()=>setPlaying(false)} onEnded={()=>{setStarted(false);setPlaying(false);}}
      onLoadedMetadata={e=>{if(Number.isFinite(e.currentTarget.duration))setDuration(e.currentTarget.duration);}}
      onError={()=>{setPlaying(false);setError(true);}} onTimeUpdate={e=>{if(e.currentTarget.paused)setTime(e.currentTarget.currentTime);}}
      onSeeked={e=>setTime(e.currentTarget.currentTime)}/>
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
          // Keep capture on the original target for the entire gesture. Transferring
          // implicit touch capture to the collection fires lostpointercapture.
          if(e.pointerType==="mouse") (e.target as Element).setPointerCapture(e.pointerId);
        }}
        onPointerMove={e=>{
          const d=drag.current;
          if(!d||d.id!==e.pointerId)return;
          const x=e.clientX-d.x,y=e.clientY-d.y;
          if(!moved.current){
            if(Math.max(Math.abs(x),Math.abs(y))<7)return;
            if(Math.abs(y)>Math.abs(x)){drag.current=null;moved.current=true;return;}
            moved.current=true;
          }
          d.dx=x;
          const width=e.currentTarget.querySelector(".nz-crate")?.getBoundingClientRect().width||e.currentTarget.clientWidth*.35;
          const travel=width*(x>0?1.77:1.09);
          setOffset(Math.max(-1,Math.min(1,x/travel)));
        }}
        onPointerCancel={()=>{drag.current=null;setOffset(0);}}
        onLostPointerCapture={e=>{if(drag.current?.id===e.pointerId){drag.current=null;setOffset(0);}}}
        onPointerUp={e=>{
          const d=drag.current;
          if(!d||d.id!==e.pointerId)return;
          drag.current=null;
          setOffset(0);
          const dx=e.clientX-d.x,dy=e.clientY-d.y;
          if(Math.abs(dx)>Math.abs(dy)&&(Math.abs(dx)>Math.min(72,e.currentTarget.clientWidth*.14)||
            (Math.abs(dx)>22&&e.timeStamp-d.start<240))){moved.current=true;change(dx<0?1:-1);}
        }}>
        <div className="nz-crate">
          {[-2,-1,0,1,2].map(step=>{
            const i=wrap(position+step);
            const active=step===0;
            const a=pose(step),b=pose(step-direction);
            const mix=(x:number,y:number)=>x+(y-x)*progress;
            const moving=offset?{transform:`translateX(${mix(a.x,b.x)}%) scale(${mix(a.scale,b.scale)}) rotate(${mix(a.angle,b.angle)}deg)`,opacity:mix(a.opacity,b.opacity),zIndex:active||step===direction?2:1}:undefined;
            return <div key={position+step} className="nz-jacket" data-step={step} data-art={i}
              style={moving} aria-hidden={Math.abs(step)>1}>
              <div className="nz-pocket" style={offset?{transform:"translateX("+(active?68*(1-progress):step===direction?68*progress:0)+"%)"}:undefined}>
                <Disc playing={active&&playing}/>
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

      </div>
      <Lyrics key={position} time={time} track={index} seek={seek}/>
      <div className="nz-listen">
        <span>{stamp(time)}</span>
        <input type="range" aria-label="재생 위치" aria-valuetext={stamp(time)} min={0} max={duration} step={.1}
          value={Math.min(time,duration)} onChange={e=>seek(Number(e.target.value))}
          style={{backgroundSize:Math.min(100,time/duration*100)+"% 2px,100% 1px"}}/>
        <span>{stamp(duration)}</span>
        <button type="button" aria-label={label} onClick={toggle}><Transport play pause={playing}/></button>
      </div>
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
