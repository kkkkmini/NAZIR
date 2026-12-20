"use client";

import {useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";

const tracks=[
  {title:"첫 음",lines:["고요한 방 한가운데","오래 닫아 둔 건반 위로","작은 빛이 내려앉아","떨리는 손을 내밀면","잊고 지낸 내 목소리","첫 음이 되어 울린다"]},
  {title:"빈 객석",lines:["빈 객석을 바라보다","끝내 삼켜 버린 말","불이 꺼진 무대에는","혼자 남은 숨소리","누구에게 닿을까","이 작은 나의 노래"]},
  {title:"다시 부르는 날",lines:["닫힌 문틈 저 너머로","들려오는 낯익은 선율","어디선가 누군가가","내 노래를 부르네","네 목소리 곁에 서서","나도 다시 노래해"]}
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
  const line=Math.min(5,Math.floor(time/5));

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
      node.src="/nazir/demo/piano-"+i+".mp3";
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
    <audio ref={audio} src="/nazir/demo/piano-0.mp3" preload="metadata"
      onPlaying={()=>{setPlaying(true);setStarted(true);}}
      onPause={()=>setPlaying(false)} onEnded={()=>setStarted(false)}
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
        <div className="nz-lines nazir-hero-copy">
          {song.lines.map((l,i)=><button key={l} aria-current={line===i}
            tabIndex={Math.abs(i-line)<=1?0:-1} aria-hidden={Math.abs(i-line)>1}
            style={{transform:"translateY("+(i-line)*100+"%)"}} onClick={()=>seek(i*5)}>{l}</button>)}
        </div>
      </div>
      <div className="nz-deck">
        <div className="nz-progress">
          <span>{stamp(time)}</span>
          <label>
            <i style={{width:Math.min(100,time/30*100)+"%"}}/>
            <input aria-label="재생 위치" aria-valuetext={stamp(time)} type="range" min={0} max={30} step={.1} value={Math.min(30,time)} onChange={e=>seek(Number(e.target.value))}/>
          </label>
          <span>0:30</span>
        </div>
        <div className="nz-transport">
          <button aria-label="이전 곡" onClick={()=>toggle((index+2)%3)}><Transport prev/></button>
          <button aria-label={label} onClick={()=>toggle()}><Transport play pause={playing}/></button>
          <button aria-label="다음 곡" onClick={()=>toggle((index+1)%3)}><Transport/></button>
        </div>
        {error&&<p role="alert">음원을 불러오지 못했어요. 다시 재생해 주세요.</p>}
        <p>미리보기용 피아노 데모 · 예시 가사</p>
      </div>
    </div>
    {mini && createPortal(<div className="nz-mini">
      <button onClick={()=>panel.current?.scrollIntoView({behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth",block:"center"})}>
        <span className="nz-eq" data-playing={playing} aria-hidden><i/><i/><i/></span>{song.title} · 데모
      </button>
      <button aria-label={label} onClick={()=>toggle()}><Transport play pause={playing}/></button>
      <button aria-label="음악 닫기" onClick={()=>{audio.current?.pause();seek(0);setStarted(false);}}>×</button>
      <i style={{width:time/30*100+"%"}}/>
    </div>,slot)}
  </>;
}
