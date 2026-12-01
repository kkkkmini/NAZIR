BEGIN;
-- Independent append-only delivery journal; no payload, provider response or PII.
-- Prior attempts cannot be reconstructed, so history starts at this migration.
CREATE TABLE outbox_attempt_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL,
  lease_token varchar(100) NOT NULL,
  attempt_count integer NOT NULL,
  phase varchar(24) NOT NULL,
  failure_code varchar(40),
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT outbox_attempt_logs_count_ck CHECK (attempt_count >= 0),
  CONSTRAINT outbox_attempt_logs_phase_ck CHECK (phase IN ('CLAIMED','TERMINAL_CLAIM','LEASE_EXPIRED','RETRY','DEAD','SENT','SUPERSEDED')),
  CONSTRAINT outbox_attempt_logs_failure_ck CHECK (failure_code IS NULL OR failure_code IN ('INVALID_OUTBOX_EVENT','MIRROR_WRITE_FAILED','LEASE_ATTEMPTS_EXHAUSTED'))
);
CREATE INDEX outbox_attempt_logs_event_idx ON outbox_attempt_logs(event_id,created_at);
CREATE TRIGGER outbox_attempt_logs_no_update BEFORE UPDATE ON outbox_attempt_logs FOR EACH ROW EXECUTE FUNCTION ledger_reject_update();
CREATE TRIGGER outbox_attempt_logs_no_delete BEFORE DELETE ON outbox_attempt_logs FOR EACH ROW EXECUTE FUNCTION ledger_reject_delete();
COMMIT;
