import type { SheetSnapshot } from "./sheets-reader";
import type { MirrorRow } from "./adapter";

export interface ExpectedMirror extends MirrorRow {orderNumber:string;}
export type MirrorIssueCode = "MISSING_ROW"|"DUPLICATE_ROW"|"ORPHAN_ROW"|"VERSION_BEHIND"|"VERSION_AHEAD"|"FIELD_MISMATCH"|"MALFORMED_ROW";
export interface MirrorIssue {code:MirrorIssueCode;orderNumber?:string;count?:number;fields?:string[];}
/** Input expected rows must be derived from the event history, not current order status:
 * not every domain transition emits an event. Compare only a stable acknowledged snapshot.
 * No write-back or automatic correction. */
export function compareMirror(expected:readonly ExpectedMirror[], actual:SheetSnapshot, deferredOrderNumbers:readonly string[] = []): MirrorIssue[] {
  const deferred=new Set(deferredOrderNumbers);
  const byNumber=new Map<string,SheetSnapshot["rows"]>();
  for (const r of actual.rows) {
    const group=byNumber.get(r.orderNumber)??[];
    group.push(r);byNumber.set(r.orderNumber,group);
  }
  const wanted=new Map<string,ExpectedMirror>();
  for (const e of expected) {
    if (wanted.has(e.orderNumber)) throw new Error("EXPECTED_MIRROR_DUPLICATE");
    wanted.set(e.orderNumber,e);
  }
  const result:MirrorIssue[]=[];
  if(actual.malformedRows) result.push({code:"MALFORMED_ROW",count:actual.malformedRows});
  for(const [number,group] of byNumber) {
    if(group.length>1) result.push({code:"DUPLICATE_ROW",orderNumber:number,count:group.length});
    if(!wanted.has(number)&&!deferred.has(number)) result.push({code:"ORPHAN_ROW",orderNumber:number});
  }
  for(const [number,e] of wanted) {
    const group=byNumber.get(number);
    if(!group){result.push({code:"MISSING_ROW",orderNumber:number});continue;}
    if(group.length!==1)continue;
    const a=group[0];
    if(a.version!==e.version){
      result.push({code:a.version<e.version?"VERSION_BEHIND":"VERSION_AHEAD",orderNumber:number});continue;
    }
    const keys=new Set([...Object.keys(e.fields),...Object.keys(a.fields)]);
    const fields=[...keys].filter(k=>e.fields[k]!==a.fields[k as keyof typeof a.fields]).sort();
    if(fields.length)result.push({code:"FIELD_MISMATCH",orderNumber:number,fields});
  }
  return result;
}
