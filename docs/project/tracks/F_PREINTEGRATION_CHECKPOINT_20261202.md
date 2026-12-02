# F consolidated pre-integration checkpoint — 2026-12-02 KST

Candidate branch track-f/private-ops-batch, not integrated. Base 188cd74. Prior verified CI: be2eafc 46903103986, 421cc54 46904818650, e420cb3 46905653554 (both check/db). 1c313b1 run 46906672446: check success, db 1015 passed / 1 failed at pg_restore because runner client 18.7 vs server 16 (transaction_timeout unsupported). All earlier assertions of the combined drill reached the restore stage. This commit pins PostgreSQL 16 client in CI and asserts server/client major alignment; rerun pending. f3e37f9 added private first-admin provisioning, CI pending at time of writing.

## Integration sequence
1. Reconcile existing Work changes and latest A-1/A-2 refs with integration, review full diff of candidate (no blind merge). C retained pending Dec 3 discussion. A-1 uses Mock browser API per F_MOCK_BROWSER_HANDOFF; A-2 uses existing strict MFA admin API. D business/contracts only; E final independent QA.
2. Confirm approved isolated test database and trusted private runner. No secret export to chat/repository/logs, no protection bypass, no shared DB changes. Run Prisma migrate deploy (exact final SHA); run private DB checksum audit; validate runtime and backup role grants separately. Do not reuse original Step9 DB.
3. Configure protected integration preview test runtime, mock identity/payment, DB catalog, strict MFA, approved card issuer, mock browser opt-in. Ensure app origin, keyrings, session and rate limit configuration are valid. Existing operational env gate accepts integration Preview only. Do not enable production.
4. Provision a synthetic first admin through private bootstrap once, deliver credentials securely outside logs/chat. Verify actual browser login with fresh OTP, me, logout, role access. Do not create HTTP bootstrap.
5. Perform isolated synthetic booking, actual Sheets readback/worker delivery and retry/replay on the approved distinct test sheet. Preserve original ledger and marker safety; no manual cell writes as evidence. Private runner is still absent; do not count mock mirror as Sheets.
6. Verify actual scheduler invocation evidence, alert receiver acknowledgment, backup/restore on approved synthetic Neon targets. No external alert destination or paid service activated without approval.
7. Final CI and protected Preview smoke, owner direct testing, E QA. All gates require evidence for the exact final SHA; target Dec 6 not guaranteed.

## Hard blockers
Current connector cannot run commands with injected external credentials; GitHub secrets/environment metadata endpoints rejected; Vercel Sandbox not provisioned; no approved new target or confirmed available budget. Existing Work local changes unknown. Real provider ledger for mock interrupted payment is not persistent; normal test checkout only. Real Toss/NICE and manual transfer deferred. No resources created or credentials changed by this commit.
