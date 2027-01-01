export type Sale={show:string;day:string;weekday:number;hour:number;discount:string;size:number;orders:number;revenue:number}
export type Seat={show:string;key:string;status:string}
export type Hit={day:string;source:string;device:string;event:string;campaign:string;creative:string;hits:number}
export type Report={asOf:string;sales:Sale[];seats:Seat[];traffic:Hit[]}
export const sum=<T,>(items:T[],value:(t:T)=>number)=>items.reduce((s,t)=>s+value(t),0)
export const qty=(s:Sale)=>s.size*s.orders
export const shift=(date:string,days:number)=>new Date(Date.parse(date.slice(0,10))+86400000*days).toISOString().slice(0,10)
export const gap=(a:string,b:string)=>(Date.parse(a.slice(0,10))-Date.parse(b.slice(0,10)))/86400000
export function showName(s:string){
  return s.slice(5,10).replace('-','/')+' '+'일월화수목금토'[new Date(s.slice(0,10)).getUTCDay()]+' '+s.slice(11,16)
}
export function summary(data:Report){
 const today=data.asOf.slice(0,10)
 // Friday–Thursday, aligned with the Friday opening on 2026-12-25.
 const first=shift(today,-((new Date(today).getUTCDay()+2)%7))
 return [...new Set(data.seats.map(s=>s.show))].sort().map(show=>{
  const seats=data.seats.filter(s=>s.show===show)
  const sold=seats.filter(s=>s.status==='SOLD').length
  const left=seats.filter(s=>s.status==='AVAILABLE').length
  const recent=sum(data.sales.filter(s=>s.show===show&&s.day>=first),qty)
  const days=gap(show,first)
  const target=days<=0?0:Math.min(left+recent,Math.max(1,Math.round((left+recent)*7/days)))
  return {show,sold,left,recent,target,first}
 })
}
export function together(cells:{key:string;row:string;col:number}[],available:Set<string>,size:number){
 const eligible=new Set<string>()
 let groups=0
 let run:typeof cells=[]
 function close(){
  groups+=Math.floor(run.length/size)
  if(run.length>=size)run.forEach(c=>eligible.add(c.key))
  run=[]
 }
 for(const cell of [...cells].sort((a,b)=>a.row.localeCompare(b.row)||a.col-b.col)){
  const prev=run.at(-1)
  if(prev&&(prev.row!==cell.row||cell.col!==prev.col+1))close()
  if(available.has(cell.key))run.push(cell)
  else close()
 }
 close()
 return {eligible,groups}
}
export const percent=(a:number,b:number)=>b>0?(100*a/b).toFixed(1)+'%':'—'
