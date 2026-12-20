"use client";

import {useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";

const tracks=[
  {title:"첫 음",lines:["고요한 방 한가운데","오래 닫아 둔 건반 위로","작은 빛이 내려앉아","떨리는 손을 내밀면","잊고 지낸 내 목소리","첫 음이 되어 울린다"],wave:[91,70,70,90,65,68,75,66,66,70,59,77,87,74,82,75,68,80,76,64,80,73,66,93,84,70,87,67,60,77,61,65,79,61,57,99,85,77,93,69,65,79,63,65,75,61,78,91,72,78,79,65,76,63,61,77,62,66,90,77,67,83,69,69,82,66,61,86,71,61,100,87,73,96,76,69,78,63,65,78,59,80,82,71,82,79,54,48,43,34,28,24,22,18,14,12,10,9,8,8]},
  {title:"빈 객석",lines:["빈 객석을 바라보다","끝내 삼켜 버린 말","불이 꺼진 무대에는","혼자 남은 숨소리","누구에게 닿을까","이 작은 나의 노래"],wave:[94,69,60,74,87,63,63,81,71,62,64,75,93,81,77,86,71,62,59,88,74,63,62,93,79,70,67,89,65,58,63,84,71,64,64,96,73,63,73,86,64,62,79,75,72,65,77,95,81,73,84,76,64,58,82,64,56,60,87,73,66,65,88,68,63,69,81,63,59,54,100,83,75,76,88,65,67,78,65,56,63,75,92,71,68,82,64,45,42,37,28,21,20,18,14,11,10,9,8,8]},
  {title:"다시 부르는 날",lines:["닫힌 문틈 저 너머로","들려오는 낯익은 선율","어디선가 누군가가","내 노래를 부르네","네 목소리 곁에 서서","나도 다시 노래해"],wave:[100,86,93,83,85,71,70,72,60,79,61,80,82,71,89,67,82,66,75,64,76,66,65,91,77,81,77,74,81,70,78,64,82,69,65,93,70,81,68,76,65,71,72,66,75,62,75,94,82,91,72,80,68,72,68,72,63,58,87,78,84,75,76,77,70,75,68,77,71,62,92,78,89,75,81,66,67,69,54,76,58,79,84,73,87,71,54,42,32,27,21,20,17,16,13,11,10,9,8,8]}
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
      <div className="nz-cover" data-song={index} data-play={playing}>
        <span>PIANO DEMO　/　0{index+1}</span>
        <div key={index} className="nz-lines nazir-hero-copy">
          <div style={{transform:"translateY("+(-line*3.1)+"rem)"}}>
            {song.lines.map((l,i)=><button key={l} aria-current={line===i} onClick={()=>seek(i*5)}>{l}</button>)}
          </div>
        </div>
      </div>
      <div className="nz-deck">
        <h3 className="nazir-hero-copy">{song.title}</h3>
        <p>미리보기용 피아노 데모 · 예시 가사</p>
        <div className="nz-wave">
          {song.wave.map((height,i)=><i key={i} style={{height:height+"%",background:i<time/30*100?"#181819":"#d3d3d7"}}/>)}
          <input aria-label="재생 위치" aria-valuetext={stamp(time)} type="range" min={0} max={30} step={.1} value={Math.min(30,time)} onChange={e=>seek(Number(e.target.value))}/>
        </div>
        <div className="nz-timing"><span>{stamp(time)}</span><span>0:30</span></div>
        <div className="nz-transport">
          <button aria-label="이전 곡" onClick={()=>toggle((index+2)%3)}><Transport prev/></button>
          <button aria-label={label} onClick={()=>toggle()}><Transport play pause={playing}/></button>
          <button aria-label="다음 곡" onClick={()=>toggle((index+1)%3)}><Transport/></button>
        </div>
        {error&&<p role="alert">음원을 불러오지 못했어요. 다시 재생해 주세요.</p>}
        {tracks.map((t,i)=><button key={t.title} className="nz-track" onClick={()=>toggle(i)} aria-pressed={index===i}>
          <small>0{i+1}</small>{t.title}<Transport play pause={i===index&&playing}/>
        </button>)}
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
