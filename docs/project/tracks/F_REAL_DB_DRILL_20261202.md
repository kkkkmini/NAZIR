# Integrated PostgreSQL drill (candidate)

One contract test in the existing real PostgreSQL 16 CI job exercises real booking creation, Mock browser payment handler, invalid CSRF, different subject, concurrent same-key replay, primary approval, sold seats and ticket issuance, hold expiry, mock mirror Outbox delivery and no duplicate work, consistency check, populated logical pg_dump / pg_restore and fingerprint comparison. This uses disposable local databases only and no external secrets. It does not test the Next browser UI or Google Sheets / external alert providers, nor restore Neon. CI evidence is required before claiming a pass.

The test requires matching pg_dump/pg_restore major version available on CI. No changes to production, protected Preview, D assets, policy or A frontend. If a failure occurs inspect actual CI and fix rather than relax the assertions.
