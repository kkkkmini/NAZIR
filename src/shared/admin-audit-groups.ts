/** Operational filter categories, shared by UI and server. Raw audit rows remain unchanged. */
export const AUDIT_GROUPS = [
 {value:"booking",label:"예매·취소",actions:["ORDER_CONTACT_SEARCH","MANUAL_TRANSFER_EXPIRED","MANUAL_TRANSFER_UNPAID_CANCELED","MANUAL_TRANSFER_EXCEPTION_CLOSED","MANUAL_TRANSFER_REPORT_REJECTED"]},
 {value:"payment",label:"입금",actions:["BANK_RECEIPT_RECORDED","BANK_RECEIPT_APPROVED","MANUAL_RECEIPT_ATTESTED","MANUAL_RECEIPT_AMOUNT_REVIEWED","BANK_RECEIPT_REVIEW_REQUIRED","BANK_RECEIPT_RETURN_CONFLICT","PAYMENT_REQUERY"]},
 {value:"refund",label:"환불",actions:["BANK_EXCEPTION_RETURN_CLAIMED","BANK_EXCEPTION_RETURN_VERIFIED","MANUAL_TRANSFER_REQUEST_RECEIVED","MANUAL_REFUND_CLAIMED","MANUAL_REFUND_PAYOUT_ATTESTED","MANUAL_REFUND_DESTINATION_REGISTERED","MANUAL_REFUND_OUTGOING_VERIFIED","REFUND_REQUEST","SEAT_REFUND_INTAKE","REFUND_APPROVE","REFUND_PG_EXECUTED","REFUND_SELECT_CANCEL","REFUND_WITHDRAW","REFUND_COMPLETE"]},
 {value:"seat",label:"좌석·회차",actions:["MANUAL_SALES_CONTROL","SEAT_BLOCK","SEAT_UNBLOCK","SEAT_MOVE","RESERVE_RELEASE"]},
 {value:"admin",label:"관리자·로그인",actions:["ADMIN_CREATE","ADMIN_UPDATE","ADMIN_LOGIN","ADMIN_LOGOUT","ADMIN_MFA_ENROLL","ADMIN_MFA_ROTATE","ADMIN_DEACTIVATE","ADMIN_ACTIVATE","ADMIN_DELETE","ADMIN_REVOKE_SESSIONS","ADMIN_TEST_BOOTSTRAP"]},
] as const;
export const AUDIT_GROUP_OPTIONS=[...AUDIT_GROUPS.map(({value,label})=>({value,label})),{value:"other",label:"기타"}];
export function auditGroupActions(group:string):{actions:string[];exclude:boolean}|null{
 if(group==="other")return {actions:AUDIT_GROUPS.flatMap(g=>[...g.actions]),exclude:true};
 const match=AUDIT_GROUPS.find(g=>g.value===group);
 return match?{actions:[...match.actions],exclude:false}:null;
}
