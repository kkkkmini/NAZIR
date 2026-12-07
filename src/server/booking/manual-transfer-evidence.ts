/** Bank observation validation. No API calls, no fabricated PG values. */
export interface ReceiptObservation {
 accountAlias:string;transactionReference:string;amountWon:number;receivedAt:string;
}
export interface CheckedReceipt {accountAlias:string;transactionReference:string;amount:bigint;receivedAt:Date}
const ALIAS=/^[a-zA-Z0-9_-]{1,40}$/;
const REF=/^[A-Za-z0-9._:-]{1,100}$/;
export function checkReceipt(input:ReceiptObservation):CheckedReceipt{
 if(!ALIAS.test(input.accountAlias)||!REF.test(input.transactionReference)||!Number.isSafeInteger(input.amountWon)||input.amountWon<=0||typeof input.receivedAt!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(input.receivedAt))throw new Error("invalid bank evidence");
 const receivedAt=new Date(input.receivedAt);if(!Number.isFinite(receivedAt.getTime()))throw new Error("invalid bank timestamp");
 return {accountAlias:input.accountAlias,transactionReference:input.transactionReference,amount:BigInt(input.amountWon),receivedAt};
}
export type ReceiptDecision="NORMAL"|"LATE"|"EARLY"|"UNDERPAID"|"OVERPAID"|"SEATS_RELEASED"|"ALREADY_PAID"|"FUTURE";
export function decideReceipt(r:CheckedReceipt,order:{status:string;total:bigint;createdAt:Date;depositDueAt:Date;dbNow:Date;ownsAllSeats:boolean}):ReceiptDecision{
 if(order.status==="PAID"||order.status==="REFUNDED")return "ALREADY_PAID";
 if(order.status!=="PENDING"||!order.ownsAllSeats)return "SEATS_RELEASED";
 if(r.receivedAt>order.dbNow)return "FUTURE";
 if(r.receivedAt<order.createdAt)return "EARLY";
 if(r.receivedAt>=order.depositDueAt)return "LATE";
 if(r.amount<order.total)return "UNDERPAID";
 if(r.amount>order.total)return "OVERPAID";
 return "NORMAL";
}
