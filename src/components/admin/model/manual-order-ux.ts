import type {OrderRow,OrderDetail} from "../api/types";
import type {LabelDef} from "./labels";
export type ManualDetailTab="receipt"|"refund"|"history";
export const MANUAL_DETAIL_TABS=[{key:"receipt",label:"입금·취소"},{key:"refund",label:"티켓 환불"},{key:"history",label:"처리 이력"}] as const;
export function manualStatus(o:Pick<OrderRow,"status"|"depositReportedAt"|"holdExpiresAt"|"serverNow"|"depositDueAt"|"activeSeatRefundStatus">):LabelDef{
 if(o.status==="PENDING"){
 if(o.depositReportedAt)return {label:"입금 확인 대기",tone:"amber"};
 const now=Date.parse(o.serverNow??"");
 if(now>=Date.parse(o.holdExpiresAt??""))return {label:"만료 처리 대상",tone:"gray"};
 if(now>=Date.parse(o.depositDueAt??""))return {label:"입금 완료 요청 대기",tone:"blue"};
 return {label:"입금 대기",tone:"blue"};
 }
 if(o.status==="PAID"){
  if(o.activeSeatRefundStatus==="REQUESTED")return {label:"환불 대기",tone:"amber"};
  if(o.activeSeatRefundStatus==="VERIFYING")return {label:"송금 확인 중",tone:"amber"};
  return {label:"예매 확정",tone:"green"};
 }
 if(o.status==="REFUNDED")return {label:"전액 환불",tone:"purple"};
 if(o.status==="CANCELED")return {label:"취소",tone:"gray"};
 if(o.status==="EXPIRED")return {label:"만료",tone:"gray"};
 return {label:"상태 확인 필요",tone:"red"};
}
export function initialManualTab(o:Pick<OrderDetail,"refunds">,from:string,focusRefund:string|null):ManualDetailTab{
 if(focusRefund)return "refund";
 if(from.startsWith("/admin/deposits?")){
 const view=new URLSearchParams(from.split("?")[1]).get("view");
 if(view==="refunds")return "refund";
 if(view)return "receipt";
 }
 return o.refunds.some(r=>r.status==="REQUESTED"||r.status==="VERIFYING")?"refund":"receipt";
}
export function manualGuide(o:Pick<OrderDetail,"status"|"depositReportedAt"|"holdExpiresAt"|"serverNow"|"depositDueAt"|"refunds">){
 if(o.refunds.some(r=>r.status==="VERIFYING"))return {title:"환불 증빙 확인",text:"이미 시작된 환불입니다. 송금을 반복하지 말고 증빙을 확인하세요."};
 if(o.refunds.some(r=>r.status==="REQUESTED"))return {title:"환불 요청 검토",text:"고객 요청, 환불 대상 좌석과 금액을 확인하고 처리하세요."};
 if(o.status==="PENDING"){
 if(o.depositReportedAt)return {title:"입금 확인",text:"고객이 입금 완료를 요청했습니다. 은행에서 정상 입금을 확인하면 예매를 확정합니다. 좌석은 확인까지 보호됩니다."};
 if(manualStatus(o).label==="만료 처리 대상")return {title:"미입금 주문 만료",text:"보호 시간이 지났습니다. 만료 상태를 확인하고, 실제 입금이 있다면 예외로 기록하세요."};
 return {title:"입금 대기",text:"은행 거래를 확인했다면 입금 정보를 기록하세요. 고객의 입금 완료 요청만으로는 발권되지 않습니다."};
 }
 if(o.status==="PAID")return {title:"예매 확정",text:"발권된 티켓을 확인할 수 있습니다. 추가 입금은 별도 예외 기록, 티켓 환불은 환불 탭에서 처리하세요."};
 return {title:"종료된 주문",text:"기존 좌석을 다시 확보하지 않습니다. 추가·지연 입금이 있다면 별도 예외 처리하세요."};
}

/** Only offer manual rejection for a reported order after its hold expires with no recorded funds.
 * The server independently revalidates the transaction before releasing seats. */
export function canRejectUnfundedReport(row:{status:string;phase:string;server_now:string;hold_expires_at:string}|null, receiptCount:number|undefined, amountReview:{net:number;returnPending:boolean}|null):boolean{
 return !!row&&row.status==="PENDING"&&row.phase==="REPORTED"&&
 Date.parse(row.server_now)>=Date.parse(row.hold_expires_at)&&receiptCount===0&&
 (!amountReview||amountReview.net===0&&!amountReview.returnPending);
}
