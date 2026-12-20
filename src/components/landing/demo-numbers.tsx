"use client";

import {useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";

const tracks=[
{title:"기회가 있다면",src:"/nazir/numbers/opportunity.mp3",duration:70},
{title:"꿈쟁이",src:"/nazir/numbers/number-03.mp3",duration:50},
{title:"그를 위한 기도",src:"/nazir/numbers/number-06.mp3",duration:50}
];
const stamp=(n:number)=>Math.floor(n/60)+":"+String(Math.floor(n%60)).padStart(2,"0");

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
  const [index,setIndex]=useState(0);
  const song=tracks[index];
  const [duration,setDuration]=useState(70);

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
    if(i!==index){node.pause();node.src=tracks[i].src;setIndex(i);setDuration(tracks[i].duration);setTime(0);}
    if(node.ended)node.currentTime=0;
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
      onPause={()=>setPlaying(false)} onEnded={()=>{setStarted(false);setPlaying(false);}}
      onLoadedMetadata={e=>{if(Number.isFinite(e.currentTarget.duration))setDuration(e.currentTarget.duration);}}
      onTimeUpdate={e=>setTime(e.currentTarget.currentTime)}/>
    <div ref={panel} className="nz-music">
      <div className="nz-record-stage" data-playing={playing}>
        <div className="nz-record-sleeve"><div className="nz-record-art"/><div className="nz-record-type"><span>THE NAZIR</span><strong>나지르</strong><small>ORIGINAL MUSICAL</small></div></div>
        <div className="nz-vinyl"><div className="nz-vinyl-label"><span>NAZIR</span><small>OST</small></div></div>
      </div>
      <div className="nz-album-meta"><div><span>ORIGINAL SOUNDTRACK · PREVIEW</span><h3>{song.title}</h3><p>뮤지컬 나지르</p></div><span className="nz-track-count">{String(index+1).padStart(2,"0")} / 03</span></div>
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
          <button aria-label="이전 곡" onClick={()=>toggle((index+2)%3)}><Transport prev/></button>
          <button aria-label={label} onClick={()=>toggle()}><Transport play pause={playing}/></button>
          <button aria-label="다음 곡" onClick={()=>toggle((index+1)%3)}><Transport/></button>
        </div>
        {error&&<p role="alert">음원을 불러오지 못했어요. 다시 재생해 주세요.</p>}
        
      </div>
      <div className="nz-record-tracks" aria-label="넘버 선택">{tracks.map((t,i)=><button key={t.src} aria-pressed={i===index} onClick={()=>toggle(i)}><span>{i===index&&playing?"Ⅱ":"▷"}</span><strong>{t.title}</strong><small>{stamp(t.duration)}</small></button>)}</div>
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
