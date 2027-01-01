export const sources = ["instagram","friend","group","kakao","naver","google","youtube","unknown"] as const;
export const campaigns = ["winter","couple_2027","youth","qa","none"] as const;
export const creatives = ["story_a","story_b","scene","date","poster","none"] as const;
export const devices = ["mobile","desktop","tablet","unknown"] as const;
export const stages = ["visit","start","seats","order"] as const;
export const answers = ["REFERRAL","ORGANIZATION","SOCIAL","SEARCH","OTHER","UNKNOWN"] as const;
export type Stage = typeof stages[number];
export type Tags = {source:typeof sources[number];campaign:typeof campaigns[number];creative:typeof creatives[number]};
const hosts: [Tags["source"], string[]][] = [
  ["instagram", ["instagram.com"]], ["kakao", ["kakao.com", "kakaocorp.com", "kakao.link"]],
  ["naver", ["naver.com", "naver.me"]], ["google", ["google.com", "google.co.kr"]],
  ["youtube", ["youtube.com", "youtu.be"]],
];
const oneOf = <T extends readonly string[]>(list:T, val:unknown): val is T[number] =>
  typeof val==="string" && (list as readonly string[]).includes(val);

export function channel(query:string, ref:string): Tags {
  const params=new URLSearchParams(query);
  const tag=<T extends readonly string[]>(key:string,list:T):T[number]|undefined => {
    const value=params.get("utm_"+key)?.toLowerCase();
    return oneOf(list,value)?value:undefined;
  };
  let source=tag("source",sources);
  if(!source && ref){
    try {
      const url=new URL(ref);
      if(url.protocol==="http:"||url.protocol==="https:"){
        const host=url.hostname;
        source=hosts.find(([,domains])=>domains.some(d=>host===d||host.endsWith("."+d)))?.[0];
      }
    }catch{/* unknown */}
  }
  return {source:source||"unknown",campaign:tag("campaign",campaigns)||"none",creative:tag("content",creatives)||"none"};
}
export function advance(previous:number, stage:string){
  const index=(stages as readonly string[]).indexOf(stage);
  return index===previous+1 && index>=0 ? index : previous;
}
export type CountFields=[number,Tags["source"],Tags["campaign"],Tags["creative"],typeof devices[number],Stage];
export function valid(input:unknown):input is CountFields {
  if(!Array.isArray(input)||input.length!==6) return false;
  const [hour,source,campaign,creative,device,event]=input;
  return Number.isSafeInteger(hour)&&oneOf(sources,source)&&oneOf(campaigns,campaign)&&oneOf(creatives,creative)&&oneOf(devices,device)&&oneOf(stages,event);
}
export function bucketKst(hour:number,now:number){
  const current=Math.floor(now/3600000);
  if(!Number.isSafeInteger(hour)||hour>current||hour<current-24)return null;
  const date=new Date((hour+9)*3600000);
  return {day:date.toISOString().slice(0,10),hour:date.getUTCHours()};
}
