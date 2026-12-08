BEGIN;
CREATE UNIQUE INDEX manual_outgoing_reference_global_uq ON admin_audit_logs ((after_data->>'referenceHash')) WHERE action IN ('MANUAL_REFUND_OUTGOING_VERIFIED','BANK_EXCEPTION_RETURN_VERIFIED');
CREATE UNIQUE INDEX bank_exception_claim_uq ON admin_audit_logs (target_id) WHERE action='BANK_EXCEPTION_RETURN_CLAIMED';
CREATE UNIQUE INDEX bank_exception_verified_uq ON admin_audit_logs (target_id) WHERE action='BANK_EXCEPTION_RETURN_VERIFIED';
COMMIT;
