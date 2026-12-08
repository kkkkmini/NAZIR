-- Manual outgoing bank evidence: one outgoing transaction per refund and one verified evidence per refund.
-- Evidence remains in the existing append-only audit ledger. No raw bank reference or account number.
BEGIN;
CREATE UNIQUE INDEX manual_refund_outgoing_reference_uq ON admin_audit_logs ((after_data->>'referenceHash')) WHERE action='MANUAL_REFUND_OUTGOING_VERIFIED';
CREATE UNIQUE INDEX manual_refund_outgoing_target_uq ON admin_audit_logs (target_id) WHERE action='MANUAL_REFUND_OUTGOING_VERIFIED';
CREATE UNIQUE INDEX manual_refund_claim_target_uq ON admin_audit_logs (target_id) WHERE action='MANUAL_REFUND_CLAIMED';
COMMIT;
