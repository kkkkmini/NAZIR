BEGIN;
-- Internal notification intents, not proof of external delivery. No raw payload or PII.
CREATE TABLE operational_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code varchar(40) NOT NULL,
  dedupe_key varchar(200) NOT NULL,
  severity varchar(8) NOT NULL,
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT operational_alerts_code_ck CHECK (code IN ('PAYMENT_UNKNOWN_10M','PAYMENT_UNKNOWN_IMMINENT','REVIEW_CRITICAL','OUTBOX_DEAD','JOB_UNHEALTHY')),
  CONSTRAINT operational_alerts_severity_ck CHECK (severity IN ('WARN','CRITICAL'))
);
CREATE UNIQUE INDEX operational_alerts_code_dedupe_uq ON operational_alerts(code,dedupe_key);
CREATE TRIGGER operational_alerts_no_update BEFORE UPDATE ON operational_alerts FOR EACH ROW EXECUTE FUNCTION ledger_reject_update();
CREATE TRIGGER operational_alerts_no_delete BEFORE DELETE ON operational_alerts FOR EACH ROW EXECUTE FUNCTION ledger_reject_delete();

-- Each invocation owns its own run ID. A stale invocation cannot overwrite a newer run.
CREATE TABLE internal_job_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_name varchar(32) NOT NULL,
  started_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at timestamptz(6),
  outcome varchar(12),
  CONSTRAINT internal_job_runs_name_ck CHECK (job_name IN ('expire-orders','recover-payments','deliver-outbox','check-consistency')),
  CONSTRAINT internal_job_runs_outcome_ck CHECK (outcome IS NULL OR outcome IN ('SUCCESS','FAILED')),
  CONSTRAINT internal_job_runs_finish_ck CHECK ((finished_at IS NULL AND outcome IS NULL) OR (finished_at IS NOT NULL AND outcome IS NOT NULL AND finished_at >= started_at))
);
CREATE INDEX internal_job_runs_job_start_idx ON internal_job_runs(job_name,started_at);
COMMIT;
