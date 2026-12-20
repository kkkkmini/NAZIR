"use client";

import {useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";

const tracks=[
  {title:"꿈쟁이",src:"/nazir/numbers/number-03.mp3"},
  {title:"한 번뿐인 인생",src:"/nazir/numbers/number-04.mp3"},
  {title:"그를 위한 기도",src:"/nazir/numbers/number-06.mp3"},
  {title:"한 걸음 한 걸음",src:"/nazir/numbers/number-11.mp3"}
];
const stamp=(n:number)=>"0:"+String(Math.floor(n)).padStart(2,"0");

function Transport({play,pause,prev}:{play?:boolean;pause?:boolean;prev?:boolean}){
  return <svg width="21" height="21" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
    {pause?<path d="M6 4h4v16H6zm8 0h4v16h-4z"/>:play?<path d="M6 3v18l15-9Z"/>:
      <path transform={prev?"translate(24 0) scale(-1 1)":undefined} d="M4 5v14l11-7zm12 0h3v14h-3z"/>}
  </svg>;
}

export function DemoNumbers(){
  const audio=useRef<HTMLAudioElement>(null);
  const panel=useRef<HTMLDivElement>(null);
  const [index,setIndex]=useState(0);
  const [time,setTime]=useState(0);
  const [playing,setPlaying]=useState(false);
  const [error,setError]=useState(false);
  const [away,setAway]=useState(false);
  const [started,setStarted]=useState(false);
  const [slot,setSlot]=useState<HTMLElement|null>(null);
  const song=tracks[index];
  const [duration,setDuration]=useState(50);

  useEffect(()=>{
    const node=audio.current!;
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
      node.pause();
      window.removeEventListener("nz:booking",fade);
    };
  },[]);

  function toggle(i=index){
    const node=audio.current!;
    if(i===index&&!node.paused){node.pause();return;}
    if(i!==index){
      node.src=tracks[i].src;
      setDuration(50);
      setIndex(i);
      setTime(0);
    }
    setError(false);
    setSlot(document.getElementById("nz-audio-slot"));
    node.play().catch(e=>{if(e.name!=="AbortError")setError(true);});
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
      onPause={()=>setPlaying(false)} onEnded={()=>setStarted(false)}
      onLoadedMetadata={e=>{if(Number.isFinite(e.currentTarget.duration))setDuration(e.currentTarget.duration);}}
      onTimeUpdate={e=>setTime(e.currentTarget.currentTime)}/>
    <div ref={panel} className="nz-music">
      <div className="nz-trackbar" role="group" aria-label="곡 선택">
        {tracks.map((t,i)=><button key={t.title} onClick={()=>toggle(i)} aria-pressed={index===i}>
          {t.title}
        </button>)}
        <span aria-hidden style={{transform:"translateX("+index*100+"%)"}}/>
      </div>
      <div className="nz-cover" data-song={index} data-play={playing}>
        <div key={index} className="nz-film"/>
        <div className="nz-lines" style={{height:"auto"}}>
          <span style={{display:"block",fontSize:11,letterSpacing:".12em",opacity:.7}}>MUSICAL NUMBER</span>
          <strong style={{display:"block",fontSize:"clamp(20px,5vw,30px)",marginTop:8}}>{song.title}</strong>
        </div>
      </div>
      <div className="nz-deck">
        <div className="nz-progress">
          <span>{stamp(time)}</span>
          <label>
            <i style={{width:Math.min(100,time/duration*100)+"%"}}/>
            <input aria-label="재생 위치" aria-valuetext={stamp(time)} type="range" min={0} max={duration} step={.1} value={Math.min(duration,time)} onChange={e=>seek(Number(e.target.value))}/>
          </label>
          <span>{stamp(duration)}</span>
        </div>
        <div className="nz-transport">
          <button aria-label="이전 곡" onClick={()=>toggle((index+tracks.length-1)%tracks.length)}><Transport prev/></button>
          <button aria-label={label} onClick={()=>toggle()}><Transport play pause={playing}/></button>
          <button aria-label="다음 곡" onClick={()=>toggle((index+1)%tracks.length)}><Transport/></button>
        </div>
        {error&&<p role="alert">음원을 불러오지 못했어요. 다시 재생해 주세요.</p>}
        <p>넘버 미리듣기</p>
      </div>
    </div>
    {mini && createPortal(<div className="nz-mini">
      <button onClick={()=>panel.current?.scrollIntoView({behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth",block:"center"})}>
        <span className="nz-eq" data-playing={playing} aria-hidden><i/><i/><i/></span>{song.title}
      </button>
      <button aria-label={label} onClick={()=>toggle()}><Transport play pause={playing}/></button>
      <button aria-label="음악 닫기" onClick={()=>{audio.current?.pause();seek(0);setStarted(false);}}>×</button>
      <i style={{width:time/duration*100+"%"}}/>
    </div>,slot)}
  </>;
}
