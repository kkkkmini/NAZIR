/** Synthetic review data only. Not a refund policy or production quote calculator. */
export const DEMO_REFUND_ITEMS = [
  { id: "demo-1", label: "E열 9번", seatKey: "seat-e-09", paid: 40000, feeRate: 0, fee: 0, refund: 40000, eligible: true },
  { id: "demo-2", label: "E열 10번", seatKey: "seat-e-10", paid: 40000, feeRate: 0, fee: 0, refund: 40000, eligible: true },
  { id: "demo-3", label: "E열 11번", seatKey: "seat-e-11", paid: 40000, feeRate: 0, fee: 0, refund: 40000, eligible: true },
] as const;

export type DemoRefundItem = { id: string; label: string; seatKey: string; paid: number; feeRate: number; fee: number; refund: number; eligible: boolean };
export type RefundProgress = "REQUESTED" | "PROCESSING" | "COMPLETED";

export function demoRefundQuote(ids: readonly string[], items: readonly DemoRefundItem[] = DEMO_REFUND_ITEMS) {
  const selected = items.filter(item => item.eligible && ids.includes(item.id));
  return { selected, retained: items.filter(item => !selected.includes(item)), paid: selected.reduce((n,item)=>n+item.paid,0), fee: selected.reduce((n,item)=>n+item.fee,0), refund: selected.reduce((n,item)=>n+item.refund,0) };
}

/** Visible ticket status is not evidence that a bank refund has been sent. */
export function ticketCounts(items: readonly { ticketStatus?: string | null }[]) {
  return { voided: items.filter(i=>i.ticketStatus==="VOID").length, retained: items.filter(i=>i.ticketStatus==="ISSUED"||i.ticketStatus==="USED").length };
}
