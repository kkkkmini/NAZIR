# F — Preview-only email authentication candidate

- Baseline: 5afe09a; preserve the existing protected Preview and TOTP.
- Exact rehearsal branch and existing isolated runtime DB guard, strict MFA opt-in plus independent email flag.
- Only the existing director-preview@example.test STAFF account, with password and enrolled TOTP unchanged. Recipient configured separately as a private branch environment variable; no address or credentials in Git.
- HMAC of code + browser binding + account credential state, 5 minute DB-clock expiry, 60 second resend interval, existing shared IP/email attempt limits. Consumption and session issuance share the transaction. Email proof is recorded separately and cannot satisfy a TOTP-required action.
- Resend API (onboarding@resend.dev for the verified Resend account recipient only); no new npm package. No provider payload or code logs.
- Before activation: CI check + DB contract, apply transactional migration using the dedicated test DB owner's normal migration workflow, verify least-privilege grants, configure NAZIR_ADMIN_EMAIL_OTP_RECIPIENT and NAZIR_ADMIN_EMAIL_OTP_ENABLED only on track-f/protected-rehearsal-candidate; RESEND_API_KEY scoped only there. Do not use production or disable TOTP. Validate protected browser send, email delivery, login/logout, rejection of TOTP-required actions, and existing TOTP login. All actual delivery/deployment checks are pending.
