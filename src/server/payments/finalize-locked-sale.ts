/** Shared seat/order/ticket settlement. The caller MUST have authenticated and validated real evidence,
 * locked quota -> order -> payments -> seats -> holds and supplied the entire sellable item set.
 * recordPrimary must write the corresponding SUCCEEDED PRIMARY payment in the same transaction.
 * No provider call, no independent transaction and no partial sale. */
import type {SqlExecutor} from "../db/sql";
import {appendOrderEvent,newTicketNumber,orderPaidPayload} from "./records";
export interface LockedSaleInput {
 orderId:string;orderStatus:string;orderNumber:string;totalAmount:bigint;paymentId:string;
 seats:readonly {id:string;soldOrderItemId:string}[];
 holds:readonly {id:string}[];
 ticketsFor:readonly {orderItemId:string;sessionSeatId:string}[];
 source:string;
 recordPrimary:()=>Promise<void>;
}
export async function finalizeLockedSale(tx:SqlExecutor,input:LockedSaleInput){
 const {orderId,orderStatus,orderNumber,totalAmount,paymentId}=input;
 const itemBySeat=new Map(input.seats.map(s=>[s.id,s.soldOrderItemId]));
 if(!itemBySeat.size||itemBySeat.size!==input.seats.length||input.holds.length!==itemBySeat.size||new Set(input.holds.map(h=>h.id)).size!==itemBySeat.size||input.ticketsFor.length!==itemBySeat.size||new Set(input.ticketsFor.map(t=>t.sessionSeatId)).size!==itemBySeat.size||input.ticketsFor.some(t=>itemBySeat.get(t.sessionSeatId)!==t.orderItemId))throw new Error("invalid complete sale plan");


  for (const seatId of [...itemBySeat.keys()].sort()) {
    const r = await tx<{ id: string }>(
      `UPDATE "session_seats" SET "status" = 'SOLD', "sold_order_item_id" = $2::uuid, "updated_at" = now()
        WHERE "id" = $1::uuid AND "status" = 'AVAILABLE' AND "sold_order_item_id" IS NULL RETURNING "id"`,
      [seatId, itemBySeat.get(seatId)],
    );
    if (r.length !== 1) throw new Error("tx2-sale: seat precondition lost under lock");
  }
  const h = await tx<{ id: string }>(`UPDATE "seat_holds" SET "status" = 'CONVERTED', "ended_at" = now(), "updated_at" = now() WHERE "order_id" = $1::uuid AND "status" = 'CONFIRMING' RETURNING "id"`, [orderId]);
  const planned = new Set(input.holds.map((x) => x.id));
  if (h.length !== planned.size || h.some((x) => !planned.has(x.id))) throw new Error("tx2-sale: hold set changed under lock");
  await input.recordPrimary();
  const [paid] = await tx<{ paid_at: Date }>(
    `UPDATE "orders" SET "status" = 'PAID', "confirmed_payment_id" = $3::uuid, "paid_at" = now(), "closed_at" = now(), "updated_at" = now()
      WHERE "id" = $1::uuid AND "status" = $2 AND "confirmed_payment_id" IS NULL RETURNING "paid_at"`,
    [orderId, orderStatus, paymentId],
  );
  if (!paid) throw new Error("tx2-sale: order precondition lost under lock");
  const tickets: { id: string; ticketNumber: string; orderItemId: string }[] = [];
  for (const t of input.ticketsFor) {
    const ticketNumber = newTicketNumber();
    const [row] = await tx<{ id: string }>(
      `INSERT INTO "tickets" ("ticket_number", "order_item_id", "session_seat_id", "status", "issued_at") VALUES ($1, $2::uuid, $3::uuid, 'ISSUED', now()) RETURNING "id"`,
      [ticketNumber, t.orderItemId, t.sessionSeatId],
    );
    tickets.push({ id: row.id, ticketNumber, orderItemId: t.orderItemId });
  }
  await tx(`INSERT INTO "order_status_logs" ("order_id", "from_status", "to_status", "source", "note") VALUES ($1::uuid, $2, 'PAID', $3, 'sale confirmed')`, [orderId, orderStatus, input.source]);
  for (const s of input.seats)
    await tx(`INSERT INTO "seat_status_logs" ("session_seat_id", "from_status", "to_status", "order_item_id", "reason", "actor_type") VALUES ($1::uuid, 'AVAILABLE', 'SOLD', $2::uuid, 'sale confirmed', 'SYSTEM')`, [
      s.id,
      s.soldOrderItemId,
    ]);
  await appendOrderEvent(tx, orderId, "ORDER_PAID", orderPaidPayload({ orderNumber: orderNumber, seatCount: tickets.length, totalAmount: totalAmount, paidAt: paid.paid_at }));
  return { kind: "sold" as const, orderId: orderId, paymentId: paymentId, tickets };
}
