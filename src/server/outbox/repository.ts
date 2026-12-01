import { randomUUID } from "node:crypto";
import type { SqlExecutor } from "../db/sql";

export interface ClaimPolicy {
  leaseMs: number;
  maxAttempts: number;
}
export interface ClaimedEvent {
  id: string;
  aggregateId: string;
  eventType: string;
  version: bigint;
  payload: unknown;
  leaseToken: string;
  attemptCount: number;
  newerSent: boolean;
  exhausted: boolean;
}
export function positiveInt(value: number): boolean {
  return Number.isInteger(value) && value > 0 && value <= 2147483647;
}
export interface OutboxClaims {
  claim(policy: ClaimPolicy): Promise<ClaimedEvent | null>;
  complete(event: ClaimedEvent, outcome: "SENT" | "SUPERSEDED"): Promise<boolean>;
}
type ClaimRow = {
  id: string; aggregate_id: string; event_type: string; version: string; payload: unknown;
  attempt_count: number; newer_sent: boolean; exhausted: boolean;
};

/** Each operation is one atomic SQL statement, outside any provider call.
 * DB time determines due/lease timestamps. A unique token per claim fences DB acknowledgements,
 * including reclaims made by the same process. The adapter must separately fence external writes.
 */
export class SqlOutboxRepository implements OutboxClaims {
  constructor(protected readonly sql: SqlExecutor, private readonly aggregateId?: string) {}

  async claim(policy: ClaimPolicy): Promise<ClaimedEvent | null> {
    if (!positiveInt(policy.leaseMs) || !positiveInt(policy.maxAttempts)) throw new Error("INVALID_OUTBOX_POLICY");
    const leaseToken = randomUUID();
    // DEAD is deliberately a blocker for later partial snapshots: an operator must restore
    // missing history. A newer SENT row is the documented exception: no external write is needed.
    const [r] = await this.sql<ClaimRow>(
      `WITH candidate AS (
        SELECT e.id, e.attempt_count AS previous_count, CASE WHEN e.status='PROCESSING' THEN e.locked_by ELSE NULL END AS expired_token, e.attempt_count >= $2::int AS exhausted,
          EXISTS (
            SELECT 1 FROM outbox_events n
            WHERE n.aggregate_type = e.aggregate_type AND n.aggregate_id = e.aggregate_id
              AND n.aggregate_version > e.aggregate_version AND n.status = 'SENT'
          ) AS newer_sent
        FROM outbox_events e
        WHERE e.aggregate_type = 'ORDER' AND ($4::uuid IS NULL OR e.aggregate_id = $4::uuid) AND (
          (e.status IN ('PENDING', 'RETRY') AND (e.next_retry_at IS NULL OR e.next_retry_at <= statement_timestamp()))
          OR (e.status = 'PROCESSING' AND e.locked_until <= statement_timestamp())
        ) AND (
          NOT EXISTS (
            SELECT 1 FROM outbox_events p
            WHERE p.aggregate_type = e.aggregate_type AND p.aggregate_id = e.aggregate_id
              AND p.aggregate_version < e.aggregate_version AND p.status NOT IN ('SENT', 'SUPERSEDED')
          )
          OR EXISTS (
            SELECT 1 FROM outbox_events n
            WHERE n.aggregate_type = e.aggregate_type AND n.aggregate_id = e.aggregate_id
              AND n.aggregate_version > e.aggregate_version AND n.status = 'SENT'
          )
        )
        ORDER BY e.created_at, e.aggregate_version, e.id
        LIMIT 1 FOR UPDATE OF e SKIP LOCKED
      )
      , claimed AS (UPDATE outbox_events e SET status = 'PROCESSING',
        locked_by = $3, locked_until = statement_timestamp() + $1::int * interval '1 millisecond',
        next_retry_at = NULL, updated_at = statement_timestamp(),
        attempt_count = CASE WHEN c.exhausted OR c.newer_sent THEN e.attempt_count ELSE e.attempt_count + 1 END
      FROM candidate c WHERE e.id = c.id
      RETURNING e.id, e.aggregate_id, e.event_type, e.aggregate_version::text AS version,
        e.payload, e.attempt_count, c.newer_sent, c.exhausted, c.previous_count, c.expired_token),
      expired AS (INSERT INTO outbox_attempt_logs(event_id,lease_token,attempt_count,phase)
        SELECT id,expired_token,previous_count,'LEASE_EXPIRED' FROM claimed WHERE expired_token IS NOT NULL RETURNING id),
      journal AS (INSERT INTO outbox_attempt_logs(event_id,lease_token,attempt_count,phase)
        SELECT id,$3,attempt_count,CASE WHEN exhausted OR newer_sent THEN 'TERMINAL_CLAIM' ELSE 'CLAIMED' END FROM claimed RETURNING id)
      SELECT id,aggregate_id,event_type,version,payload,attempt_count,newer_sent,exhausted FROM claimed`,
      [policy.leaseMs, policy.maxAttempts, leaseToken, this.aggregateId ?? null],
    );
    if (!r) return null;
    return {
      id: r.id, aggregateId: r.aggregate_id, eventType: r.event_type,
      version: BigInt(r.version), payload: r.payload, leaseToken,
      attemptCount: r.attempt_count, newerSent: r.newer_sent, exhausted: r.exhausted,
    };
  }

  async complete(event: ClaimedEvent, outcome: "SENT" | "SUPERSEDED"): Promise<boolean> {
    if (outcome !== "SENT" && outcome !== "SUPERSEDED") throw new Error("INVALID_OUTBOX_OUTCOME");
    const rows = await this.sql<{ id: string }>(
      `WITH delivered AS (UPDATE outbox_events SET status = $3::text, locked_by = NULL, locked_until = NULL,
        next_retry_at = NULL, last_error = NULL, updated_at = clock_timestamp(),
        sent_at = CASE WHEN $3::text = 'SENT' THEN clock_timestamp() ELSE NULL END
      WHERE id = $1::uuid AND status = 'PROCESSING' AND locked_by = $2
        AND locked_until > clock_timestamp()
      RETURNING id,attempt_count), journal AS (
        INSERT INTO outbox_attempt_logs(event_id,lease_token,attempt_count,phase)
        SELECT id,$2,attempt_count,$3 FROM delivered RETURNING id
      ), resolved AS (
        UPDATE review_cases r SET status='RESOLVED', resolution_action='OUTBOX_DELIVERED',
          resolution_note='Verified delivery or safe supersession', resolved_at=clock_timestamp(), updated_at=clock_timestamp()
        FROM delivered d WHERE r.case_type='OUTBOX_DEAD' AND r.dedupe_key='outbox:' || d.id::text AND r.status IN ('OPEN','IN_PROGRESS')
        RETURNING r.id
      ) SELECT id FROM delivered`,
      [event.id, event.leaseToken, outcome],
    );
    return rows.length === 1;
  }
}
