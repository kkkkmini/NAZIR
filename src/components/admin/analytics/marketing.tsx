"use client";
import {useState} from "react";
import {adminClient} from "../api/client";
import {useAsync} from "../ui/hooks";
import {PageHeader,ErrorState,LoadingBlock} from "../ui/primitives";
import Link from "../ui/link";
import {gap,shift,summary,qty,sum,showName,percent,together,type Report,type Hit} from "@/shared/sales-analysis";
import {layoutFor,LUMINA_LAYOUT_VERSION} from "@/components/venue/layout";
import "./marketing.css";

const tabs=["종합","유입 경로","예매 과정","예매 패턴","회차 분석"];
const won=(v:number)=>v.toLocaleString("ko-KR")+"원";
const date=(s:string)=>s.slice(5,10).replace("-","/");
export function Marketing(){
 const q=useAsync(signal=>adminClient().request<Report>("/admin/analytics",{signal}),[]);
 return <div className="naz-mkt">
  <PageHeader title="마케팅 분석" actions={<Link className="adm-btn" href="/admin/seats">좌석 관리</Link>}/>
  {q.status==="error"?<ErrorState error={q.error} onRetry={q.reload}/>:q.data?
  <Studio data={q.data} refresh={q.reload}/>:<LoadingBlock/>}
 </div>
}

export function Studio({data,refresh}:{data:Report;refresh:()=>void}){
 const [tab,setTab]=useState(0);
 const [show,select]=useState("");
 const [period,setPeriod]=useState(7);
 const [source,setSource]=useState("");
 const sessions=summary(data);
 const today=data.asOf.slice(0,10);
 const hits=data.traffic.filter(h=>h.day>=shift(today,1-period)&&h.day<=today);
 const global=tab===1||tab===2;
 const rows=sessions.filter(s=>!show||s.show===show);
 const sales=data.sales.filter(s=>!show||s.show===show);
 return <>
 <div className="mk-head"><span>테스트 환경 · {data.asOf} 기준</span><button onClick={refresh}>새로고침</button></div>
 <nav aria-label="마케팅 분석">{tabs.map((t,i)=><button key={t} aria-pressed={i===tab} onClick={()=>setTab(i)}>{t}</button>)}</nav>
 <div className="mk-head">
 {global?<select aria-label="집계 기간" value={period} onChange={e=>setPeriod(+e.target.value)}>{[7,14,28].map(p=><option key={p} value={p}>최근 {p}일</option>)}</select>:
 <select aria-label="공연 회차" value={show} onChange={e=>select(e.target.value)}><option value="">전체 회차</option>{sessions.map(s=><option key={s.show} value={s.show}>{showName(s.show)}</option>)}</select>}
 <span>{global?"방문 시점 기준 · 한국 시간":"판매 차단 좌석 제외"}</span></div>
 {tab===0&&<Overview rows={rows} sales={sales} today={today} inspect={s=>{select(s);setTab(4)}}/>}
 {global&&<Traffic hits={hits} funnel={tab===2} source={source} change={setSource} inspect={s=>{setSource(s);setTab(2)}}/>}
 {tab===3&&<Patterns sales={sales}/>}
 {tab===4&&<Venue seats={data.seats.filter(s=>!show||s.show===show)} single={!!show} key={show}/>}
 </>
}
type Rows=ReturnType<typeof summary>;
function Overview({rows,sales,today,inspect}:{rows:Rows;sales:Report["sales"];today:string;inspect:(s:string)=>void}){
 const [target,toggle]=useState(true);
 const [metric,set]=useState(0);
 if(!rows.length)return <p>등록된 회차가 없어요.</p>;
 const first=rows[0].first, end=shift(first,6);
 const sold=sum(rows,r=>r.sold),left=sum(rows,r=>r.left),recent=sum(rows,r=>r.recent),goal=sum(rows,r=>r.target);
 const start=sales.reduce((d,s)=>s.day<d?s.day:d,first);
 const points=Array.from({length:gap(today,start)+1},(_,i)=>{
  const day=shift(start,i);
  return sum(sales.filter(s=>metric===1?s.day===day:s.day<=day),s=>metric===2?s.revenue:qty(s))
 });
 const line=metric===0&&target&&goal>0;
 const max=Math.max(1,...points,line?sold-recent+goal:0);
 const x=(i:number)=>8+584*i/Math.max(1,gap(line?end:today,start));
 const y=(n:number)=>186-172*n/max;
 const labels=["누적 판매","일별 판매","누적 판매액"];
 const slow=[...rows].sort((a,b)=>(b.target-b.recent)-(a.target-a.recent))[0];
 return <>
 <section>
 <div className="mk-head"><div>{labels.map((title,i)=><button key={title} aria-pressed={i===metric} onClick={()=>set(i)}>{title}</button>)}</div>
 {!metric&&<label><input type="checkbox" checked={target} onChange={()=>toggle(!target)}/> 목표선 보기</label>}</div>
 <div className="mk-head"><strong>{metric===2?won(sum(sales,s=>s.revenue)):(metric?points.at(-1):sold)+"석"}</strong>
 {line&&<span className="mk-gold">┄ {date(end)} 목표 {sold-recent+goal}석</span>}</div>
 <svg className="mk-chart" viewBox="0 0 600 194" preserveAspectRatio="none" role="img" aria-label={labels[metric]+" 추이"}>
 {[14,57,100,143,186].map(v=><path key={v} stroke="#e5ebe7" d={"M0 "+v+"H600"}/>)}
 <polyline fill="none" stroke="#17674e" strokeWidth="3" vectorEffect="non-scaling-stroke" points={points.map((v,i)=>x(i)+","+y(v)).join(" ")}/>
 {line&&<line x1={x(Math.max(0,gap(first,start)-1))} y1={y(sold-recent)} x2={x(gap(end,start))} y2={y(sold-recent+goal)} stroke="#a66513" strokeDasharray="6 4" strokeWidth="2"/>}
 {points.map((v,i)=><circle key={i} cx={x(i)} cy={y(v)} r="4" fill="#17674e"><title>{date(shift(start,i))} · {metric===2?won(v):v+"석"}</title></circle>)}
 </svg>
 <div className="mk-head"><span>{date(start)}</span><span>오늘 {date(today)}</span>{line&&<span>{date(end)}</span>}</div>
 <details><summary>날짜별 수치</summary>{points.map((v,i)=><div key={i} className="mk-head">{date(shift(start,i))}<b>{metric===2?won(v):v+"석"}</b></div>)}</details>
 <p>현재 유효한 판매 좌석을 입금 확정일로 집계해요. 취소된 좌석은 제외해요.</p>
 </section>
 <section><div className="mk-head"><h2>{date(first)} – {date(end)} 주간 목표</h2><b>{recent} / {goal}석</b></div>
 <progress value={Math.min(recent,goal)} max={goal||1} aria-label="주간 목표 달성률"/>
 <p>{goal?recent>=goal?"이번 주 목표를 달성했어요.":"이번 주 목표까지 "+(goal-recent)+"석 남았어요.":"남은 판매 기간이 없거나 매진됐어요."}　현재 잔여 {left}석</p>
 <details><summary>목표 계산 기준</summary>금요일부터 목요일까지, 각 공연 전날까지 남은 개방 좌석을 고르게 나눠 계산해요. 좌석 개방과 환불에 따라 다시 계산돼요.</details>
 </section>
 <section><h2>회차별 판매</h2>
 {slow.target>slow.recent&&<p>{showName(slow.show)} 공연은 이번 주 목표까지 {slow.target-slow.recent}석 남았어요.</p>}
 <div className="mk-row"><span>공연</span><span>누적</span><span>남은 좌석</span><span>이번 주 / 목표</span></div>
 {rows.map(r=><button key={r.show} className="mk-row" onClick={()=>inspect(r.show)}><b>{showName(r.show)}</b><span>{r.sold}</span><span>{r.left}</span><span>{r.recent} / {r.target}</span></button>)}</section></>
}

const channels:Record<string,string>={instagram:"인스타그램",group:"교회·단체",friend:"지인 공유",kakao:"카카오",youtube:"유튜브",naver:"네이버",google:"구글",unknown:"미확인"};
const devices:Record<string,string>={mobile:"모바일",desktop:"PC",tablet:"태블릿",unknown:"미확인"};
const steps=["visit","start","seats","order"];
const titles=["방문","예매 시작","좌석 선택","주문 생성"];
const counts=(hits:Hit[])=>steps.map(e=>sum(hits.filter(h=>h.event===e),h=>h.hits));
function Traffic({hits,funnel,source,change,inspect}:{hits:Hit[];funnel:boolean;source:string;change:(v:string)=>void;inspect:(v:string)=>void}){
 const [device,setDevice]=useState("");
 const [group,groupBy]=useState<"source"|"campaign"|"creative">("source");
 const [boost,adjust]=useState(2);
 const filtered=hits.filter(h=>(!device||h.device===device)&&(!funnel||!source||source===h.source));
 const nums=counts(filtered);
 const labels:Record<string,string>={...channels,none:"미지정",qa:"테스트",youth:"청년부",winter:"겨울",couple_2027:"커플",poster:"포스터",scene:"공연 장면",date:"데이트",story_a:"스토리 A",story_b:"스토리 B"};
 return <section>
 <div className="mk-head"><h2>{funnel?"예매 단계별 도달":"경로별 방문과 주문"}</h2>
 <select aria-label="기기" value={device} onChange={e=>setDevice(e.target.value)}><option value="">전체 기기</option>{Object.entries(devices).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select>
 {funnel?<select aria-label="유입 경로" value={source} onChange={e=>change(e.target.value)}><option value="">전체 경로</option>{Object.entries(channels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select>:
 <select aria-label="비교 기준" value={group} onChange={e=>groupBy(e.target.value as typeof group)}><option value="source">유입 경로</option><option value="campaign">캠페인</option><option value="creative">홍보 소재</option></select>}</div>
 {!nums[0]?<p>선택한 조건의 방문 기록이 없어요.</p>:funnel?<>
 {nums.map((v,i)=><div key={i} className="mk-step"><div className="mk-head"><b>{titles[i]}　{v}회</b><span>방문 대비 {percent(v,nums[0])}</span></div>
 <progress max={nums[0]} value={v} aria-label={titles[i]}/>
 {i>0&&<small>이전 단계 대비 {percent(v,nums[i-1])} 진행</small>}</div>)}
 <details><summary>주문 생성률이 올라가면?</summary>
 <label>방문 대비 주문 생성률 +{boost}%p <input type="range" min="1" max="10" value={boost} onChange={e=>adjust(+e.target.value)}/></label>
 <p>같은 방문 횟수에서 약 {Math.max(0,Math.min(nums[0]-nums[3],Math.round(nums[0]*boost/100)))}건 추가 주문을 가정한 값이에요.</p></details></>:
 <><div className="mk-row"><span>구분</span><span>방문</span><span>예매 시작</span><span>주문 생성</span></div>
 {[...new Set(filtered.map(h=>h[group]))].map(k=>({k,n:counts(filtered.filter(h=>h[group]===k))})).sort((a,b)=>b.n[0]-a.n[0]).map(({k,n})=>
 <div key={k} className="mk-row">{group==="source"?<button onClick={()=>inspect(k)}>{labels[k]||k}</button>:<b>{labels[k]||k}</b>}<span>{n[0]}</span>{[1,3].map(i=><span key={i} style={{backgroundColor:'rgba(30,130,88,'+Math.min(.22,.22*n[i]/(n[0]||1))+')'}}>{n[i]}<small>{percent(n[i],n[0])}</small></span>)}</div>)}</>}
 <p>같은 탭의 방문을 기준으로 집계해요. 주문 생성은 입금 확정과 구분되며, 다른 탭으로 이동하거나 기록이 누락되면 차이가 생길 수 있어요.</p>
 </section>
}

function Patterns({sales}:{sales:Report["sales"]}){
 const [bySeat,setBySeat]=useState(true);
 if(!sales.length)return <p>확정된 판매 기록이 없어요.</p>;
 const value=bySeat?qty:(s:Report["sales"][number])=>s.orders;
 const total=sum(sales,value);
 const heat=Array.from({length:24},(_,hour)=>Array.from({length:7},(_,day)=>sum(sales.filter(s=>s.hour===hour&&s.weekday===day),value)));
 const max=Math.max(1,...heat.flat());
 const names:Record<string,string>={EARLY_BIRD:"얼리버드",NONE:"일반",GROUP:"다인",HANDONG:"한동대",STUDENT:"대학생",YOUTH:"유스",SENIOR:"경로",NAME_NA:"이름 할인",DISABILITY:"장애인",HANDONG_ALUMNI:"한동대 졸업생",NON_CAPITAL_REGION:"수도권 외",PARTNER_CHURCH:"협력 교회",NAZIR_FAMILY:"나지르 팀원"};
 return <><div className="mk-head"><h2>예매 매수와 할인</h2><div><button aria-pressed={bySeat} onClick={()=>setBySeat(true)}>좌석 수</button><button aria-pressed={!bySeat} onClick={()=>setBySeat(false)}>주문 수</button></div></div>
 <div className="mk-grid">{["예매 매수","할인 유형"].map((title,i)=>{
 const key=(s:Report["sales"][number])=>i?s.discount:s.size>=4?"4매 이상":s.size+"매";
 return <section key={i}><h2>{title}</h2>{[...new Set(sales.map(key))].sort().map(k=>{
 const n=sum(sales.filter(s=>key(s)===k),value);
 return <div className="mk-step" key={k}><div className="mk-head">{names[k]||k}<b>{n}{bySeat?"석":"건"} · {percent(n,total)}</b></div><progress max={total} value={n} aria-label={k}/></div>
 })}</section>
 })}</div>
 <section><h2>예매 시간대</h2><p>한국 시간 · 확정된 예매의 주문 시각 기준이에요.</p>
 <div className="mk-heat"><span/>{[..."월화수목금토일"].map(d=><span key={d}>{d}</span>)}</div>
 {heat.map((h,i)=><div className="mk-heat" key={i}><span>{i}시</span>{h.map((n,j)=><span key={j} style={{background:'rgba(17,108,83,'+(.04+.74*n/max)+')',color:n/max>.6?'white':'#16372b'}}>{n||""}</span>)}</div>)}</section></>
}

function Venue({seats,single}:{seats:Report["seats"];single:boolean}){
 const [size,set]=useState(0);
 const [selected,pick]=useState("");
 const cells=layoutFor(LUMINA_LAYOUT_VERSION)!.seats;
 const lo=Math.min(...cells.map(c=>c.col)),hi=Math.max(...cells.map(c=>c.col));
 const available=new Set(seats.filter(s=>s.status==="AVAILABLE").map(s=>s.key));
 const {eligible,groups}=together([...cells],available,size||2);
 const values=cells.map(c=>{
 const all=seats.filter(s=>s.key===c.key);
 const open=all.filter(s=>s.status==="SOLD"||s.status==="AVAILABLE").length;
 const sold=all.filter(s=>s.status==="SOLD").length;
 const label=c.row+c.number+" · "+(size?(eligible.has(c.key)?size+"인 연석":available.has(c.key)?"그 외 빈자리":"예매 불가"):open?"개방 "+open+"회 중 "+sold+"회 판매":"판매 대상 제외");
 return {...c,label,color:size?(eligible.has(c.key)?"#16765a":available.has(c.key)?"#e8b358":"#e4e8e7"):open?'rgba(12,110,75,'+(.08+.92*sold/open)+')':'#c9cecf'}
 });
 return <section><div className="mk-head"><h2>좌석별 판매 현황</h2>
 {single&&<select aria-label="연석 보기" value={size} onChange={e=>set(+e.target.value)}><option value="0">판매 현황</option>{[2,3,4].map(n=><option key={n} value={n}>{n}인 연석</option>)}</select>}</div>
 <p>{size?size+"명이 함께 앉을 수 있는 자리는 최대 "+groups+"팀이에요.":single?"판매된 좌석은 진한 초록색이에요.":"회차를 선택하면 함께 앉을 수 있는 자리를 볼 수 있어요."}</p>
 <div className="mk-stage">무대</div>
 <div className="mk-map" style={{gridTemplateColumns:"repeat("+(hi-lo+2)+",1fr)"}}>
 {[..."ABCDEFGHIJ"].map((r,i)=><span key={r} style={{gridColumn:1,gridRow:i+1}}>{r}</span>)}
 {values.map(c=><button key={c.key} aria-label={c.label} title={c.label} onClick={()=>pick(c.key)} style={{gridColumn:c.col-lo+2,gridRow:c.row.charCodeAt(0)-64,background:c.color}}/>)}</div>
 <p>{size?"초록 · 함께 앉을 수 있는 자리　노랑 · 그 외 빈자리　회색 · 예매 불가":"초록색이 진할수록 개방 대비 판매 비율이 높아요. 회색은 판매 대상에서 제외했어요."}</p>
 <b aria-live="polite">{values.find(v=>v.key===selected)?.label||"좌석을 선택해 보세요."}</b></section>
}
