import type {JobName} from "./monitoring";
type Obj=Record<string,unknown>;
function record(value:unknown):Obj|null{
  return value!==null&&typeof value==="object"&&!Array.isArray(value)?value as Obj:null;
}
function count(v:unknown):boolean{return typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;}
function bad(o:Obj|null,keys:string[]):boolean{return !o||keys.some(k=>!count(o[k])||o[k]!==0);}
function counts(o:Obj|null,keys:string[]):boolean{return !!o&&keys.every(k=>count(o[k]));}
/** A successful HTTP status is not a successful scheduled run. Invalid or incomplete summaries fail closed. */
export async function jobResponseFailed(job:JobName,response:Response):Promise<boolean>{
  if(!response.ok)return true;
  try{
    const s=record(await response.clone().json());
    if(!s)return true;
    switch(job){
      case "expire-orders":
        return !counts(s,["scanned","expired","releasedSeats","alreadyEnded","notDue","needsReview","failed"])||bad(s,["failed","needsReview"]);
      case "recover-payments":
        return !counts(s,["claimed","prolonged"])||typeof s.providerAvailable!=="boolean"||
          !counts(record(s.tx3),["scanned","unknown","other","errors"])||bad(record(s.tx3),["errors"])||
          !counts(record(s.results),["approved","failed","rescheduled","lost_claim","error"])||
          bad(record(s.results),["error","lost_claim"])||bad(record(s.escalation),["reviewErrors"])||
          (s.providerAvailable===false&&s.prolonged!==0);
      case "deliver-outbox":
        return !counts(s,["claimed","sent","superseded","retry","dead","lostLease"])||bad(s,["dead","lostLease","retry"]);
      case "check-consistency":
        return !counts(s,["quotaMismatches","seatMismatches","orderMismatches","mockRecords","openedCases"])||
          bad(s,["quotaMismatches","seatMismatches","orderMismatches","mockRecords"]);
      default:return true;
    }
  }catch{return true;}
}
