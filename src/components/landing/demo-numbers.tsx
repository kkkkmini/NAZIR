"use client";

import {useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";

const tracks=[
{title:"나지르 선서",src:"/nazir/numbers/highlight-01.mp3",duration:20,cover:"/nazir/numbers/cover-01.webp"},
{title:"꿈쟁이",src:"/nazir/numbers/highlight-03.mp3",duration:27,cover:"/nazir/numbers/cover-02.webp"},
{title:"그를 위한 기도",src:"/nazir/numbers/highlight-06.mp3",duration:35,cover:"/nazir/numbers/cover-03.webp"},
{title:"내 삶에 찾아온 노래",src:"/nazir/numbers/highlight-09.mp3",duration:27,cover:"/nazir/numbers/cover-04.webp"},
{title:"한 걸음 한 걸음",src:"/nazir/numbers/highlight-11.mp3",duration:27,cover:"/nazir/numbers/cover-05.webp"}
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

// Provisional line starts in seconds relative to each edited highlight.
// Refine against the recording after listening QA.
const lyricCues: [number,string][][]=[
  [
    [
      0,
      "무너진 이 땅을 치유하고 회복하라"
    ],
    [
      8,
      "나지르 나지르 나지르"
    ],
    [
      13.6,
      "나지르 나지르 나지르"
    ]
  ],
  [
    [
      0,
      "하늘이 높았었던 우리가"
    ],
    [
      3.8,
      "처음 만났던 그 날로부터"
    ],
    [
      7.6,
      "쓰여진 아름다운 이야기"
    ],
    [
      12.8,
      "긴 밤을 보내며 눈물 훔치는 이들아"
    ],
    [
      19.2,
      "조금만 더 가자 내일의 해가 뜬다"
    ]
  ],
  [
    [
      0,
      "오 주여 이 시간"
    ],
    [
      4.5,
      "잠시 길을 잃은 영혼을 위해 기도합니다"
    ],
    [
      13.2,
      "그에게 준비하신 놀라운 섭리 가운데"
    ],
    [
      21.2,
      "그가 돌아가게 하소서"
    ],
    [
      28,
      "오 주여"
    ]
  ],
  [
    [
      0,
      "그러던 어느 날"
    ],
    [
      3.2,
      "내 삶에 찾아온 기적과도 같은"
    ],
    [
      8.1,
      "노랫말이 하나 있었죠"
    ],
    [
      12.3,
      "그때 난 알았죠"
    ],
    [
      15.5,
      "내가 숨 쉬고 노래하는 이유는"
    ],
    [
      20.8,
      "오직 주님 한 분 뿐이라는 걸"
    ]
  ],
  [
    [
      0,
      "한 걸음 한 걸음 걸어온 이 길에"
    ],
    [
      8.1,
      "분명히 새겨진 그 선하신 뜻 나 보네"
    ],
    [
      16.2,
      "눈물로 지샌 밤 또 아팠던 그 날을 지나"
    ]
  ]
];
function Lyrics({track,time,seek,hasPlayed}:{track:number;time:number;seek:(second:number)=>void;hasPlayed:boolean}){
  const lines=lyricCues[track];
  const current=lines.reduce((last,[start],i)=>time>=start?i:last,0);
  const first=current===0;
  const last=current===lines.length-1;
  return <div className="nz-lyrics" role="group" aria-label="넘버 가사">
    {lines.map(([start,line],i)=>{
      const active=i===current;
      const distance=i-current-(first?.5:0);
      const visible=active||(first?hasPlayed&&i===1:!last&&Math.abs(i-current)<=1);
      return <button key={i} type="button" tabIndex={visible?0:-1} aria-hidden={!visible}
        aria-current={active?"true":undefined} onClick={()=>seek(start)}
        style={{transform:`translateY(calc(var(--lyric-row) * ${Math.max(-2,Math.min(2,distance))}))`,opacity:active?(hasPlayed||time>0?1:.48):visible?.24:0,pointerEvents:visible?"auto":"none"}}>{line}</button>;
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
  const [trackPlayed,setTrackPlayed]=useState(false);
  const [slot,setSlot]=useState<HTMLElement|null>(null);
  const [position,setPosition]=useState(0);
  const positionRef=useRef(0);
  const index=wrap(position);
  const drag=useRef<{x:number;y:number;id:number;dx:number;start:number}|null>(null);
  const moved=useRef(false);
  const [offset,setOffset]=useState(0);
  const request=useRef(0);
  const song=tracks[index];
  const [duration,setDuration]=useState(tracks[0].duration);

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
    setTrackPlayed(false);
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
      onPlaying={()=>{setPlaying(true);setStarted(true);setTrackPlayed(true);}}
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
                <span className="nz-cover-photo" aria-hidden="true" style={{backgroundImage:`url(${tracks[i].cover})`}}/>
              </button>
            </div>;
          })}
        </div>
      </div>
      <div className="nz-song-name">
        <h3 key={position} aria-live="polite">{song.title}</h3>

      </div>
      <Lyrics key={position} track={index} time={time} seek={seek} hasPlayed={trackPlayed}/>
      <div className="nz-listen">
        <span>{stamp(time)}</span>
        <input type="range" aria-label="재생 위치" aria-valuetext={stamp(time)} min={0} max={duration} step={.1}
          value={Math.min(time,duration)} onChange={e=>seek(Number(e.target.value))}
          style={{backgroundSize:Math.min(100,time/duration*100)+"% 2px,100% 1px"}}/>
        <span>{stamp(duration)}</span>
        <div className="nz-transport" role="group" aria-label="재생 제어">
          <button type="button" aria-label="이전 곡" onClick={()=>change(-1)}><Transport prev/></button>
          <button type="button" aria-label={label} onClick={toggle}><Transport play pause={playing}/></button>
          <button type="button" aria-label="다음 곡" onClick={()=>change(1)}><Transport/></button>
        </div>
      </div>
      {error&&<p role="alert">음원을 불러오지 못했어요. 다시 재생해 주세요.</p>}
    </div>
    {mini && createPortal(<div className="nz-mini">
      <button onClick={()=>panel.current?.scrollIntoView({behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth",block:"center"})}>
        <span className="nz-mini-cover" aria-hidden="true" style={{backgroundImage:`url(${song.cover})`}}/>{song.title}
      </button>
      <button aria-label={label} onClick={()=>toggle()}><Transport play pause={playing}/></button>
      <button aria-label="음악 닫기" onClick={()=>{audio.current?.pause();seek(0);setStarted(false);}}>×</button>
      <i style={{width:time/duration*100+"%"}}/>
    </div>,slot)}
  </>;
}
