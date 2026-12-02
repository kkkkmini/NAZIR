import type { MirrorAdapter, ApplyResult } from "./adapter";
import type { OutboxRepository } from "./failure-repository";
import { projectOrderEvent, InvalidOutboxEvent } from "./projection";
import { decideFailure, validateRetryPolicy, type FailureDecision, type RetryPolicy } from "./retry";

export interface OutboxBatchSummary {
  claimed: number;
  sent: number;
  superseded: number;
  retry: number;
  dead: number;
  lostLease: number;
}
/** Claims one event at a time: a batch does not start leases for events it is not yet processing.
 * Database errors propagate rather than being misclassified as mirror failures. An unacknowledged
 * claim is recoverable after lease expiration. No provider error strings or payloads are logged.
 * Adapter must make its own writes idempotent and version-fenced, and use bounded I/O.
 */
export async function runOutboxBatch(repo: OutboxRepository, mirror: MirrorAdapter, policy: RetryPolicy, batchSize: number): Promise<OutboxBatchSummary> {
  validateRetryPolicy(policy);
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 500) throw new Error("INVALID_OUTBOX_BATCH");
  const s: OutboxBatchSummary = {claimed:0,sent:0,superseded:0,retry:0,dead:0,lostLease:0};
  while (s.claimed < batchSize) {
    const event = await repo.claim(policy);
    if (!event) break;
    s.claimed++;
    let completion: "SENT" | "SUPERSEDED" | undefined;
    let failure: FailureDecision | undefined;
    if (event.newerSent) {
      try {
        if(mirror.verifySupersession)await mirror.verifySupersession(projectOrderEvent(event.eventType,event.version,event.payload));
        completion="SUPERSEDED";
      } catch(e) {
        // A supersession claim does not increment the attempt counter. Stop and
        // surface a DEAD review instead of repeatedly acknowledging an unproven row.
        failure={kind:"DEAD",code:e instanceof InvalidOutboxEvent?"INVALID_OUTBOX_EVENT":"MIRROR_WRITE_FAILED"};
      }
    }
    else if (event.exhausted) failure = {kind:"DEAD",code:"LEASE_ATTEMPTS_EXHAUSTED"};
    else {
      let result: ApplyResult;
      try {
        const patch = projectOrderEvent(event.eventType, event.version, event.payload);
        result = await mirror.apply(patch);
        if (!["APPLIED","DUPLICATE","SUPERSEDED"].includes(result)) throw new Error("INVALID_MIRROR_RESULT");
        completion = result === "SUPERSEDED" ? "SUPERSEDED" : "SENT";
      } catch (e) {
        failure = decideFailure(event.attemptCount, e instanceof InvalidOutboxEvent ? "INVALID_OUTBOX_EVENT" : "MIRROR_WRITE_FAILED", policy);
      }
    }
    if (completion) {
      if (!(await repo.complete(event, completion))) s.lostLease++;
      else if (completion === "SENT") s.sent++;
      else s.superseded++;
    } else if (failure) {
      if (!(await repo.fail(event, failure))) s.lostLease++;
      else if (failure.kind === "DEAD") s.dead++;
      else s.retry++;
    } else throw new Error("INVALID_OUTBOX_STATE");
  }
  return s;
}
