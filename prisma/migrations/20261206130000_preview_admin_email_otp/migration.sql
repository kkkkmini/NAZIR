BEGIN;
ALTER TABLE admins ADD COLUMN preview_email_otp_hash varchar(64), ADD COLUMN preview_email_otp_sent_at timestamptz(6);
ALTER TABLE admins ADD CONSTRAINT admins_preview_email_otp_check CHECK (preview_email_otp_hash IS NULL OR (preview_email_otp_hash ~ '^[a-f0-9]{64}$' AND preview_email_otp_sent_at IS NOT NULL));
ALTER TABLE admin_sessions ADD COLUMN preview_email_verified_at timestamptz(6);
ALTER TABLE admin_sessions ADD CONSTRAINT admin_sessions_distinct_proof_check CHECK (preview_email_verified_at IS NULL OR mfa_verified_at IS NULL);
COMMIT;
