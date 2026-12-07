BEGIN;
ALTER TABLE identity_verifications ADD COLUMN kakao_callback_claimed_at TIMESTAMPTZ(6),
 ADD CONSTRAINT identity_verifications_kakao_callback_ck CHECK (
 (provider <> 'KAKAO' AND kakao_callback_claimed_at IS NULL)
 OR (provider = 'KAKAO' AND verified_name IS NULL AND verified_phone IS NULL
 AND (kakao_callback_claimed_at IS NULL OR (kakao_callback_claimed_at >= created_at AND kakao_callback_claimed_at < expires_at))));
COMMIT;
