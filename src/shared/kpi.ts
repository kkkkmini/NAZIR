export const sources = ["instagram","friend","group","kakao","naver","google","youtube","unknown"];
export const campaigns = ["winter","couple_2027","youth","qa","none"];
export const creatives = ["story_a","story_b","scene","date","poster","none"];
export const devices = ["mobile","desktop","tablet","unknown"];
export const stages = ["visit","start","seats","order"];
export const answers = ["REFERRAL","ORGANIZATION","SOCIAL","SEARCH","OTHER","UNKNOWN"];
export function channel(query:string, ref:string) {
  const params=new URLSearchParams(query);
  const tag=(key:string,list:string[])=>list.find(v=>v===params.get("utm_"+key)?.toLowerCase());
  let source=tag("source",sources);
  if(!source && ref) {
    try {
      const host=new URL(ref).hostname;
      source=sources.slice(0,-1).find(s=>[s+".com",s+".co.kr"].some(d=>host===d||host.endsWith("."+d)));
    } catch {}
  }
  return {source:source||"unknown",campaign:tag("campaign",campaigns)||"none",creative:tag("content",creatives)||"none"};
}
export function advance(previous:number, stage:string){
  const index=stages.indexOf(stage);
  return index===previous+1 && index>=0 ? index : previous;
}
export function valid(input:unknown){
  if(!Array.isArray(input)||input.length!==6) return false;
  const [hour,source,campaign,creative,device,event]=input;
  if(!Number.isSafeInteger(hour))return false;
  if(answers.includes(event))return hour===0&&[source,campaign,creative,device].every(x=>x==="none");
  return sources.includes(source)&&campaigns.includes(campaign)&&creatives.includes(creative)&&devices.includes(device)&&stages.includes(event);
}
