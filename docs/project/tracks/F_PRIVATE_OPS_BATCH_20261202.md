# F private operations batch — 2026-12-02 KST

Candidate only; separate from existing Work and integration. No real provider activity, paid resources, shared/production database changes, deployment protection bypass, or policy changes.

Read-only live checks: Step9 original isolated DB has 10 finished migrations, 0 orders/tickets/outbox, order sequence 1 uncalled; ops staging has zero public tables and two restricted roles. Existing test credentials remain scoped and undisclosed.

New private process tooling:
- `npx tsx scripts/private-ops-db-audit.ts`: exact checked-out migration checksums, incomplete/duplicate/missing detection in read-only transaction. Test DB only; staging migration still requires exact Prisma CLI and separate approved target.
- `npx tsx scripts/private-ops-sheets.ts`: read-only by default; verifies approved direct test DB, order, single v1 history, exact sheet/identity/slot and named-range history. Separate explicit process write switch; session advisory lock; actual worker and readback. Requires existing synthetic PENDING order created through booking service; does not provision fixture or replay SENT events. Do not run alongside another delivery runner. No HTTP route or persistent deployment. This integration-revision runner explicitly rejects the original 10-migration Step 9 database and requires a separately approved test target with the integration schema; the original pilot must use its exact old worker or an approved replacement strategy. The order must be backed by a MOCK booking identity. Run exact migration audit before any write.
- `npx tsx scripts/private-ops-alerts.ts`: test-only one-shot delivery, existing leased worker, explicit HTTPS destination and matching approved endpoint, bearer and stable idempotency key, exact acknowledgment; requires approved receiver that deduplicates. No actual scheduler or recipient provisioned. Receiver must not be an arbitrary untrusted destination.
- Unit tests for guards and HTTP transport. CI required on candidate SHA.

Private runner requirements: secure process-only injection, no secrets in arguments/logs/chat, NAZIR_RUNTIME_ENV=test, NAZIR_PRIVATE_OPS_ENABLED=true, explicit NAZIR_PRIVATE_OPS_DB_HOST / DB_NAME, direct DATABASE_URL_UNPOOLED. Sheets additional variables documented in private-target.ts; write only after independent review of approved synthetic order and target. Test alert variables documented in alert-http-port.ts and runner. No production or shared DB execution. No automatic deployment enablement.

Remaining: execute actual Prisma migrations in authorized environment; fixture creation and real Sheets write/retry/ambiguous response evidence; logical backup/restore; real scheduler, receiver and delivery proof; mock browser flow, A-1/A-2 integration, C policy review. Candidate does not replace F_D_ACCEPTANCE.
