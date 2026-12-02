BEGIN;
ALTER TABLE operational_alerts DROP CONSTRAINT operational_alerts_code_ck;
ALTER TABLE operational_alerts ADD CONSTRAINT operational_alerts_code_ck CHECK(code IN ('PAYMENT_UNKNOWN_10M','PAYMENT_UNKNOWN_IMMINENT','REVIEW_CRITICAL','OUTBOX_DEAD','JOB_UNHEALTHY','PG_RECONCILIATION_MISMATCH'));
-- One durable delivery per immutable alert. No provider URL, recipient or credentials.
CREATE TABLE operational_alert_deliveries (
 alert_id uuid PRIMARY KEY,
 status varchar(12) NOT NULL DEFAULT 'PENDING',
 attempt_count integer NOT NULL DEFAULT 0,
 lease_token uuid,
 locked_until timestamptz(6),
 next_attempt_at timestamptz(6),
 delivered_at timestamptz(6),
 updated_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT operational_alert_deliveries_alert_fk FOREIGN KEY(alert_id) REFERENCES operational_alerts(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
 CONSTRAINT operational_alert_deliveries_status_ck CHECK(status IN ('PENDING','PROCESSING','RETRY','SENT','DEAD')),
 CONSTRAINT operational_alert_deliveries_attempt_ck CHECK(attempt_count BETWEEN 0 AND 10),
 CONSTRAINT operational_alert_deliveries_state_ck CHECK(
  (status='PROCESSING' AND lease_token IS NOT NULL AND locked_until IS NOT NULL AND next_attempt_at IS NULL AND delivered_at IS NULL) OR
  (status='RETRY' AND lease_token IS NULL AND locked_until IS NULL AND next_attempt_at IS NOT NULL AND delivered_at IS NULL) OR
  (status='SENT' AND lease_token IS NULL AND locked_until IS NULL AND next_attempt_at IS NULL AND delivered_at IS NOT NULL) OR
  (status IN ('PENDING','DEAD') AND lease_token IS NULL AND locked_until IS NULL AND next_attempt_at IS NULL AND delivered_at IS NULL)
 )
);
CREATE INDEX operational_alert_deliveries_due_idx ON operational_alert_deliveries(status,next_attempt_at,locked_until);
CREATE TRIGGER operational_alert_deliveries_no_delete BEFORE DELETE ON operational_alert_deliveries FOR EACH ROW EXECUTE FUNCTION ledger_reject_delete();
-- Immutable successful report observations; not a payment ledger or evidence for release.
CREATE TABLE pg_reconciliation_runs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 scope_hash varchar(64) NOT NULL,
 report_from timestamptz(6) NOT NULL,
 report_to timestamptz(6) NOT NULL,
 report_entries integer NOT NULL,
 matched_ledger_rows integer NOT NULL,
 issues jsonb NOT NULL,
 created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT pg_reconciliation_runs_scope_ck CHECK(scope_hash ~ '^[0-9a-f]{64}$' AND report_to>report_from),
 CONSTRAINT pg_reconciliation_runs_counts_ck CHECK(report_entries BETWEEN 0 AND 10000 AND matched_ledger_rows BETWEEN 0 AND 20000),
 CONSTRAINT pg_reconciliation_runs_issues_ck CHECK(jsonb_typeof(issues)='object')
);
CREATE INDEX pg_reconciliation_runs_scope_idx ON pg_reconciliation_runs(scope_hash,created_at);
CREATE TRIGGER pg_reconciliation_runs_no_update BEFORE UPDATE ON pg_reconciliation_runs FOR EACH ROW EXECUTE FUNCTION ledger_reject_update();
CREATE TRIGGER pg_reconciliation_runs_no_delete BEFORE DELETE ON pg_reconciliation_runs FOR EACH ROW EXECUTE FUNCTION ledger_reject_delete();
COMMIT;
