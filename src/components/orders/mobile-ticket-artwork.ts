import { timeFmt, weekdayFmt } from "@/components/booking/format";
import { NAZIR_AGE_RATING } from "@/shared/launch-policy";

export type TicketArtwork = { startsAt: string; runtimeMinutes: number; venue: string; address: string; row: string; number: string; code: string; index: number; total: number; reference: string; used: boolean };
const W=340, H=550, SCALE=3;
const DEMO_QR="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAXIAAAFyAQAAAADAX2ykAAACo0lEQVR4nO2bQWrkMBBF/x8ZspQhB+ijyDcLOVJuYB0lBwhYy4DMn0XJjjMhk4Rxe9pQtTDG/RYfRJWqvtQUfhL5149wwHnnnXfeeeed/4xniw5kDyCTBEp7WAwH6nF+Zz5JkiZAeu7AB1Ug9wAHBEmS3vPX1uP8znxpGdrytw+2oBoBkOyO1uP8dXiNsQJpmskhVnD4z3qc/ze++/CldPVtJhbKsXqcvw4fJavFQ6wgeSek5ztxACCpHq3H+V35TNK23vTcAWl6I2Zrn4/V4/xOvNXnbUFGhfKlLqU5vjcwb02/89/hOZQONvBm65Vnkv1MjZgJlA4cDtTj/L68HnsA+VIBxAo+TGGTthwwe30+J2/1mWnqKRRL3U6ZoSI93VcAQcz9YXqc35ffzEdEfOmQptmWu30tPZSHw/Q4vy+PxXwMQpqCDUkAgjRGCTC7A83CHG9Nv/N/j23/nC8VTAKW3J07oHQQUJc8vzX9zn+PL6TGQgKYKemVG2i1o29Xv/OfhJ0OjQCQVJv/jChJS7m2N3l9PjMfpLE0V1Ij5uXAF82zPFqP87vwy74aJxCxgoivVJogIr4SSXOnzNXiujX9zn8RrX+OFdIEwDLZ2mmgNdEI8v75lHzbf21zjcs1jXUganvyyvn6nox/P/+2832NaxIDsMbL8/eU/Gb+FSBwY2nFFyKNADN9Pjopv+YvAFjCBkmq7Yc0BbVxyfP3vPzm/uQ00wyN3M80fxJv49KN6nf+C365P4l8kTisC5pJ2p2OY/U4fy2+dLCqbO0WgvTYt5uyZ9Dv/Db+vD9JALDzX+uq4gsFAEzjEXqc35df/SsBKLCzXjv/TU/3YCvNofIYPc7vy3/sn2M118pKs/VcPv+elaf/v9t555133nnnD+d/Axqif10dENwKAAAAAElFTkSuQmCC";
const dateFmt=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Seoul",year:"numeric",month:"2-digit",day:"2-digit"});
export function ticketSchedule(data: Pick<TicketArtwork,"startsAt"|"runtimeMinutes">) {
  const start=new Date(data.startsAt), end=new Date(start.getTime()+data.runtimeMinutes*60000);
  const p=Object.fromEntries(dateFmt.formatToParts(start).map(part=>[part.type,part.value]));
  return { date:p.year+"."+p.month+"."+p.day+" ("+weekdayFmt.format(start)+")", time:timeFmt.format(start)+" – "+timeFmt.format(end) };
}
// Use calendar dates in Seoul, not a rolling 24-hour countdown.
export function ticketCountdown(startsAt:string, now:Date=new Date()){
  const day=(value:Date)=>{
    const p=Object.fromEntries(dateFmt.formatToParts(value).map(part=>[part.type,part.value]));
    return Date.UTC(Number(p.year),Number(p.month)-1,Number(p.day));
  };
  return Math.round((day(new Date(startsAt))-day(now))/86400000);
}
const COUNTDOWN_FONT='"Pretendard Variable", Pretendard, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
function image(src:string):Promise<HTMLImageElement>{return new Promise((resolve,reject)=>{const i=new Image();i.onload=()=>resolve(i);i.onerror=()=>reject(new Error("티켓 이미지를 불러오지 못했습니다."));i.src=src;});}
export async function loadTicketArtwork(){
  const [logo,poster,qr]=await Promise.all([image("/nazir/brand/title-light.webp"),image("/nazir/brand/c2-stage-poster.jpeg"),image(DEMO_QR)]);
  await Promise.all([
    document.fonts.load('600 15px "Pretendard Variable"', "우리, 곧 만나요! 오늘 만나요! 입장용 QR은 공연 시작 2시간 전 공개 예정 현장 안내에 따라 입장해 주세요 공연이 종료되었습니다 입장 QR 준비 중 함께해 주셔서 감사합니다.").catch(()=>[]),
    document.fonts.load('700 23px "Pretendard Variable"', "D-0123456789DAY /").catch(()=>[]),
  ]);
  await document.fonts.ready;
  const mark=document.createElement("canvas");mark.width=logo.naturalWidth;mark.height=logo.naturalHeight;
  const c=mark.getContext("2d");if(!c)throw new Error("Canvas unavailable");
  c.drawImage(logo,0,0);c.globalCompositeOperation="source-in";c.fillStyle="#fff";c.fillRect(0,0,mark.width,mark.height);
  return {logo:mark,poster,qr};
}
type Assets=Awaited<ReturnType<typeof loadTicketArtwork>>;
export function drawTicket(canvas:HTMLCanvasElement,assets:Assets,d:TicketArtwork){
  canvas.width=W*SCALE;canvas.height=H*SCALE;
  const c=canvas.getContext("2d");if(!c)throw new Error("Canvas unavailable");
  c.scale(SCALE,SCALE);
  function round(x:number,y:number,w:number,h:number,r:number){c!.beginPath();c!.roundRect(x,y,w,h,r);c!.fill();}
  function text(t:string,x:number,y:number,size=14,weight=400,color="#fff",align:CanvasTextAlign="left",maxWidth?:number){
    c!.font=weight+" "+size+"px Arial, Pretendard, 'Noto Sans KR', 'Malgun Gothic', sans-serif";c!.fillStyle=color;c!.textAlign=align;c!.textBaseline="middle";
    if(maxWidth)c!.fillText(t,x,y,maxWidth);else c!.fillText(t,x,y);
  }
  function line(x:number,y:number,w:number){c!.strokeStyle="#ffffff29";c!.lineWidth=1;c!.beginPath();c!.moveTo(x,y);c!.lineTo(x+w,y);c!.stroke();}
  c.fillStyle="#141414";round(0,0,W,H,13);c.save();c.beginPath();c.roundRect(0,0,W,H,13);c.clip();
  const {poster,logo,qr}=assets,r=Math.max(W/poster.naturalWidth,184/poster.naturalHeight),iw=poster.naturalWidth*r,ih=poster.naturalHeight*r;
  c.save();c.beginPath();c.rect(0,0,W,184);c.clip();c.drawImage(poster,(W-iw)/2,(184-ih)*.21,iw,ih);c.restore();
  const fade=c.createLinearGradient(0,65,0,185);fade.addColorStop(0,"#14141400");fade.addColorStop(1,"#141414");c.fillStyle=fade;c.fillRect(0,65,W,120);
  c.drawImage(logo,20,24,110,110*logo.height/logo.width);
  // Quiet ticket pagination, separate from the main artwork hierarchy.
  c.save();
  c.font="500 13px "+COUNTDOWN_FONT;
  c.textAlign="right";c.textBaseline="middle";c.fillStyle="#e5e5e5";
  c.fillText(String(d.index+1)+" / "+String(d.total),320,27);
  c.restore();
  const schedule=ticketSchedule(d);
  text(schedule.date,20,190,13,400,"#c6c6c6");text(schedule.time,20,211,23,700);
  text(d.venue,20,235,12,400,"#ddd","left",300);text(d.address,20,250,10,400,"#aaa","left",300);
  text(NAZIR_AGE_RATING,20,263,10,500,"#ddd","left",300);
  line(20,274,300);
  [["FLOOR","3F"],["ROW",d.row],["SEAT",d.number]].forEach(([label,value],i)=>{
    const x=70+i*100;text(label,x,289,10,500,"#aaa","center");text(value,x,313,28,750,"#fff","center",90);
    if(i<2){c.strokeStyle="#ffffff29";c.lineWidth=1;c.beginPath();c.moveTo(x+50,285);c.lineTo(x+50,322);c.stroke();}
  });
  c.fillStyle="#fff";round(14,334,312,169,8);
  if(d.used){text("사용 완료",170,407,22,700,"#333","center");text("이미 사용된 티켓입니다.",170,438,12,400,"#777","center");}
  else{
    const now=new Date(), start=new Date(d.startsAt);
    const days=ticketCountdown(d.startsAt,now);
    const ended=now.getTime()>=start.getTime()+d.runtimeMinutes*60000;
    const opening=now.getTime()>=start.getTime()-2*60*60000;
    // Placeholder artwork only: never put an actual entry credential on a locked ticket.
    c.save();
    c.globalAlpha=.085;
    c.filter="blur(1.2px)";
    c.drawImage(qr,99,335,142,142);
    c.restore();
    const label=ended?"공연이 종료되었습니다":opening?"입장 QR 준비 중":days===0?"오늘 만나요!":"우리, 곧 만나요!";
    const count=ended||opening?"":days>0?"D-"+days:"D-DAY";
    const panelText=(value:string,x:number,y:number,size:number,weight:number,color:string,align:CanvasTextAlign="center")=>{
      c!.font=weight+" "+size+"px "+COUNTDOWN_FONT;
      c!.fillStyle=color;c!.textAlign=align;c!.textBaseline="middle";
      c!.fillText(value,x,y,288);
    };
    if(count){
      c.font="600 15px "+COUNTDOWN_FONT;
      const labelWidth=c.measureText(label).width;
      c.font="700 23px "+COUNTDOWN_FONT;
      const countWidth=c.measureText(count).width;
      const x=170-(labelWidth+9+countWidth)/2;
      panelText(label,x,402,15,600,"#313131","left");
      panelText(count,x+labelWidth+9,401,23,700,"#171717","left");
    }else{
      panelText(label,170,402,17,650,"#262626");
    }
    panelText(ended?"함께해 주셔서 감사합니다.":opening?"현장 안내에 따라 입장해 주세요.":"입장용 QR은 공연 시작 2시간 전 공개 예정",170,481,11.5,500,"#626262");
  }
  line(20,513,300);text("TICKET NO.",20,528,8,400,"#aaa");text(d.reference,20,540,10,600,"#eee","left",214);
  text(d.used?"●  사용 완료":"●  발권 완료",320,535,10,500,"#ddd","right");c.restore();
}
