import type { SettlementEventSink } from "../admin/settlement";
import { readSettlementSnapshot } from "./settlement-snapshot";
/** Internal sink for the v2 contract. Caller holds order lock and same settlement transaction.
 * Not wired to the live refund route until the v2 migration and onsite checks are validated.
 */
export const appendSettlementEvent: SettlementEventSink = async (tx, event) => {
  const snapshot = await readSettlementSnapshot(tx,event.orderId);
  if (snapshot.orderNumber !== event.orderNumber || snapshot.status !== event.status) throw new Error("SETTLEMENT_EVENT_MISMATCH");
  if (event.kind === "REVIEW_SEATS_RELEASED" && snapshot.status !== "UNFULFILLED") throw new Error("SETTLEMENT_EVENT_MISMATCH");
  if (event.kind === "REFUND_COMPLETED" && snapshot.latestRefundCompletedAt === null) throw new Error("SETTLEMENT_EVENT_MISMATCH");
  const rows = await tx<{v:unknown}>(`INSERT INTO outbox_events(event_type,aggregate_type,aggregate_id,aggregate_version,payload,status)
    SELECT $2,'ORDER',$1::uuid,max(aggregate_version)+1,$3::jsonb,'PENDING'
    FROM outbox_events WHERE aggregate_type='ORDER' AND aggregate_id=$1::uuid
    HAVING min(aggregate_version)=1 AND count(*)=max(aggregate_version)
      AND count(*) FILTER (WHERE aggregate_version=1 AND event_type='ORDER_CREATED')=1
    RETURNING aggregate_version AS v`,[event.orderId,event.kind,JSON.stringify(snapshot)]);
  if (rows.length!==1) throw new Error("SETTLEMENT_EVENT_HISTORY_MISSING");
};
