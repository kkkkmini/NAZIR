import { SqlOutboxRepository, positiveInt, type ClaimedEvent, type OutboxClaims } from "./repository";
import { FAILURE_CODES, type FailureDecision } from "./retry";

export interface OutboxRepository extends OutboxClaims {
  fail(event: ClaimedEvent, decision: FailureDecision): Promise<boolean>;
}

/** Uses one data-modifying CTE for DEAD and its review case, so they commit or roll back together.
 * WARN is a provisional operational severity (mirror failure does not undo domain writes).
 * The per-event review key is independent of attempts and respects the existing open-case unique index.
 */
export class RecoverableOutboxRepository extends SqlOutboxRepository implements OutboxRepository {
  async fail(event: ClaimedEvent, decision: FailureDecision): Promise<boolean> {
    if (!FAILURE_CODES.includes(decision.code)) throw new Error("INVALID_OUTBOX_FAILURE");
    if (decision.kind === "RETRY") {
      if (!positiveInt(decision.delayMs)) throw new Error("INVALID_OUTBOX_DELAY");
      const rows = await this.sql<{ id: string }>(
        `WITH retried AS (UPDATE outbox_events SET status = 'RETRY', locked_until = NULL, locked_by = NULL,
          next_retry_at = clock_timestamp() + $4::int * interval '1 millisecond',
          last_error = $3, updated_at = clock_timestamp()
        WHERE id = $1::uuid AND status = 'PROCESSING' AND locked_by = $2
          AND locked_until > clock_timestamp() RETURNING id,attempt_count),
        journal AS (INSERT INTO outbox_attempt_logs(event_id,lease_token,attempt_count,phase,failure_code)
          SELECT id,$2,attempt_count,'RETRY',$3 FROM retried RETURNING id)
        SELECT id FROM retried`,
        [event.id, event.leaseToken, decision.code, decision.delayMs],
      );
      return rows.length === 1;
    }
    if (decision.kind !== "DEAD") throw new Error("INVALID_OUTBOX_FAILURE");
    const [r] = await this.sql<{ changed: boolean }>(
      `WITH dead AS (
        UPDATE outbox_events SET status = 'DEAD', locked_until = NULL, locked_by = NULL,
          next_retry_at = NULL, last_error = $3, updated_at = clock_timestamp()
        WHERE id = $1::uuid AND status = 'PROCESSING' AND locked_by = $2
          AND locked_until > clock_timestamp()
        RETURNING id, aggregate_id, attempt_count
      ), journal AS (
        INSERT INTO outbox_attempt_logs(event_id,lease_token,attempt_count,phase,failure_code)
        SELECT id,$2,attempt_count,'DEAD',$3 FROM dead RETURNING id
      ), review AS (
        INSERT INTO review_cases(case_type, severity, status, order_id, dedupe_key, detail)
        SELECT 'OUTBOX_DEAD', 'WARN', 'OPEN',
          (SELECT o.id FROM orders o WHERE o.id = dead.aggregate_id),
          'outbox:' || dead.id::text,
          jsonb_build_object('eventId', dead.id::text, 'reason', $3::text)
        FROM dead
        ON CONFLICT (case_type, dedupe_key) WHERE status <> 'RESOLVED' DO NOTHING
        RETURNING id
      )
      SELECT EXISTS(SELECT 1 FROM dead) AS changed`,
      [event.id, event.leaseToken, decision.code],
    );
    return r?.changed === true;
  }
}
