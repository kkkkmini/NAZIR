# Phase 2 — transactional SMS (SOLAPI)

## Scope
- Confirmation after committed manual-transfer approval; one per order.
- Refund completion after committed actual payout; one per completed seat refund.
- Performance reminder for confirmed orders with an issued ticket, on previous KST day at/after 10:00.
- Explicit non-marketing fixed short templates with authenticated /orders link. No name, ticket token, bank account or raw phone in logs.
- No historical confirmation/refund sends before configured activation; existing confirmed orders remain eligible for the reminder.
- Separate ledger with unique event keys, transactional quota reservation, and safe failure recording. Provider acceptance is **not** proof of handset delivery. A timeout/unknown never automatically retries. Check SOLAPI console before manually resending.
- Admin > Settings > Service status shows latest 100 records, acceptance/errors, mode and configured quota. Balance, final carrier status and manual resend remain in SOLAPI console; no in-app arbitrary batch broadcast or automatic retry.
- No provider call in the payment/refund transaction. Post-response job is best-effort; daily cron at 10:00 KST catches missed work within 48h. For rapid missed-work recovery, an authenticated external scheduler can call the same endpoint more frequently, if configured. A full daily quota can defer or prevent a reminder; monitor during the run and increase quota only with provider approval.
- Existing customer and admin pages, databases, and routes remain on their current Production branch until reviewed.

## Preview rehearsal (no real messages)
Branch: feature/phase2-sms -> develop/phase2. Both are explicitly allowlisted only with the existing isolated manual-transfer test database identity. Use branch-specific Vercel Preview settings, never inherit production secrets or data. Apply the migration to the isolated test database with the designated migration owner; verify runtime role can select/insert/update sms_deliveries. Set NAZIR_SMS_ENABLED=true, NAZIR_SMS_MODE=mock, NAZIR_SMS_START_AT to actual test-start ISO time, NAZIR_SMS_DAILY_LIMIT=50. Existing test booking and login configuration still required. Test by making an invented order, approving it, declining/repeating approvals, and completing a test refund. Trigger the job endpoint using CRON_SECRET. No SOLAPI keys needed in Preview.

## Production activation gate
1. User approves the exact templates and sender number, registers sender and verifies SOLAPI personal account, charges sufficient balance, requests daily capacity (default 50, approval up to 500). Ensure planned peak combined events fit the cap.
2. Official SOLAPI documentation says message records are retained for 12 months. Before passing customer numbers to SOLAPI, review its retention and deletion/processing terms, reconcile the existing 30-day customer privacy commitment and update the public notice/processor disclosure if required. Keep NAZIR_SMS_PROVIDER_RETENTION_APPROVED=false until actually resolved.
3. Confirm Vercel Production branch is release/phase1, exact DB host/name/runtime role match existing guard, backup and restore plan, all CI tests and real-device rehearsal. Apply additive migration via owner only and grant runtime minimal SELECT/INSERT/UPDATE. The new table has no phone/body, but order ID and provider receipt require retention review too.
4. Production-scoped environment variables only: SOLAPI_API_KEY, SOLAPI_API_SECRET, SOLAPI_SENDER_NUMBER; NAZIR_SMS_MODE=live; NAZIR_SMS_START_AT=<actual activation instant>; NAZIR_SMS_DAILY_LIMIT=<approved 50..500>; NAZIR_SMS_PROVIDER_RETENTION_APPROVED=true after step 2; NAZIR_SMS_ENABLED=true last. Never paste credentials in chat, commit, or log.
5. Confirm scheduler CRON_SECRET and job; conduct one controlled real delivery to an authorized production test recipient, then verify provider status. Disable immediately if anomalies occur. Disable via NAZIR_SMS_ENABLED=false; do not delete ledger or roll back live data.
6. If activation is delayed or a receipt is uncertain, check SOLAPI console rather than enabling historical replay or deleting event keys.

Official references:
- https://solapi.com/developers/api/messages
- https://solapi.com/developers/api/authentication-api-key
- https://solapi.com/guides/daily-limit
- https://solapi.com/guides/message-status-codes
