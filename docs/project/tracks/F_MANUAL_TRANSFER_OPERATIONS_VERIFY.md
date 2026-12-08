# Manual transfer isolated Preview operational verification

## Scope
Only `track-f/manual-transfer-launch`, exact isolated Neon database and existing protected Preview. No actual money, real account identifiers, production cron, inherited credentials, new resources or protection changes. Browser acceptance is distinct from unit, DB and HTTP-handler tests.

## Automatic expiry activation (not yet enabled)
- Existing authenticated GET `/api/v1/internal/jobs/expire-orders`. Manual jobs require separate branch-only `NAZIR_TRANSFER_CRON_SECRET` and `NAZIR_TRANSFER_EXPIRY_JOB_ENABLED=true`. Never store or print credentials in the repository, client, chat or logs.
- Need an approved scheduler capable of accessing protected Preview while supplying the dedicated bearer. A production-only Vercel Cron or a GitHub scheduled workflow on default main is not an isolated Preview schedule; do not activate either from this branch.
- Proposed test cadence: 1 minute, only after approval and provider/quota confirmation. Enable branch-only `NAZIR_TRANSFER_JOB_MONITOR_ENABLED=true`, `NAZIR_TRANSFER_JOB_MONITOR_SINCE` (actual activation UTC ISO instant) and `NAZIR_TRANSFER_JOB_MONITOR_JOBS=expire-orders`.
- Acceptance: unauthenticated and wrong credentials fail; valid job runs twice independently of browser activity; due unreported holds expire, timely report remains protected after 20 minutes, PG untouched, replay releases no further seats, persisted job record shows successful execution. Failure/needs-review counts must be inspected; no guarantee based solely on HTTP 200.
- Until then use authenticated admin service-status batch fallback (max 20) or existing lazy cleanup, not as proof of automatic scheduling.

## Sheets delivery (not yet enabled)
- CSV provides complete recorded receipt cash export; v2 mirror is separate order/ticket data, not the cash ledger.
- Need approved separate non-human-editable test spreadsheet, tab ManualOrdersV2, header PILOT_HEADER_V2 from sheets-writer.ts, row capacity and first sequence, one explicitly approved synthetic order and dedicated service credentials. No existing PG target reuse.
- Use branch-only NAZIR_TRANSFER_SHEETS_* configuration from operational-config.ts; keep legacy flags false. Turn on dedicated delivery only after verifySlotHistory and exact destination check. Run one scoped worker, read exact row and version, repeat to verify idempotency, check failed/retry state. No external sheet or scheduler currently connected.

## Acceptance before handover
- Real Kakao callback, restore/recheck seats, other-account denial and cross-device lookup.
- Actual administrator email delivery and login, work counts, order detail, receipt verification, approved synthetic ticket, partial/full refund, late/duplicate/mismatch and no-deposit outcomes. Test no fake production proof.
- Browser desktop/mobile visual checks, stale/pending states, keyboard/accessibility, performance measurements, review on actual deployment. Owner noted wording of 입금 신고 and clarity of 예매 관리; defer detailed UX feedback until operational verification.
- Financial policy, bank account and transaction reference format, support and staffing, actual production auth, scheduling, external target and legal operating approvals remain release gates.
