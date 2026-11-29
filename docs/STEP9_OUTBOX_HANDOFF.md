# Step 9 — Outbox first milestone (2026-11-29)

Scope: Unit 1–3, mock-only. Base: `f2105eb825641f37b8ae4858e8c950903ebfb664`. Branch: `gpt/nazir-step9-outbox`. Do not merge without the user's approval.

## Implementation and contracts

- Unit 1: `projection.ts` validates six existing ORDER event kinds and allowlists event-time fields. No raw PII, secrets, provider keys or arbitrary error text is passed to the mirror. Partial payloads merge rather than blanking omitted fields.
- `adapter.ts` is a process-local reference mock. Duplicate versions are idempotent only when the patch matches; older versions are superseded; gaps/conflicting versions fail closed.
- Unit 2: `repository.ts` claims eligible ORDER events with `FOR UPDATE SKIP LOCKED`, DB time and a unique lease token. Same-aggregate predecessors block later partial events, including DEAD. A newer SENT event is the documented supersede exception. Old/expired leases cannot acknowledge a reclaimed claim.
- Unit 3: `retry.ts`, `failure-repository.ts`, `worker.ts`. A bounded batch claims one event at a time. External calls are outside DB transactions. Retry delay is exponential and capped; final failure/expired exhausted lease becomes DEAD. DEAD and OUTBOX_DEAD review creation are one atomic SQL statement. DB write errors propagate; an unacknowledged lease can be recovered.
- No changes to producer code, existing schema, CI, API routes, Cron or shared configuration. DB is authoritative; no mirror failure rewrites an order/payment.

## Provisional operational decisions (not production approval)

- Retry/lease/batch values are explicit inputs, no production defaults. Malformed events use bounded retry rather than immediate DEAD for now.
- OUTBOX_DEAD severity WARN, open dedupe key `outbox:<eventId>`. Confirm with Step 8 before production; administrator requeue must reset attempts as appropriate and preserve audit history. Earlier DEAD blocks successors until history is restored.
- Source vocabulary is limited to six event kinds present at the base. New producers (including refund events) must agree on projection and version semantics before integration.
- Adapter contract requires stale-write prevention even when a lease expires or an external response is ambiguous. A read-version then write Google Sheets API call is NOT atomic CAS. Do not call the mock a production adapter or implement an unsafe overwrite path.

## Verification

- Source-only local TypeScript strict compile and standalone Node smoke checks performed for the first three implementation commits (no repo dependencies/PG locally). 12/12 smoke checks passed; the six source files matched the Git blob hashes before final hardening.
- Repo Vitest unit + PostgreSQL contract tests authored in `tests/unit/outbox` and `tests/contract/schema/outbox-*.test.ts`. Coverage includes actual Step 5 create + Step 6 confirmSale, retry isolation, concurrent claim, lease recovery, stale ack, review atomicity/dedupe, and replay.
- Full repository check/db CI and final hardening verification must be recorded against the exact branch SHA; no CI result is claimed here.
- CI is triggered only at meaningful milestone pushes; avoid changing shared workflow or pushing per small commit.

## Remaining gates

Unit 4 Sheets: E-011 columns/access/auth, Q-014, and safe external write architecture. Unit 5 consistency and Unit 6 diagnostics/scheduling (Q-038) remain. Unit 7 PG reconciliation depends on Step 6 final contract. No Google or PG real integration has been exercised. No production readiness claim.

## First CI result

Run 46266796285: check passed, db 843 passed / 7 failed. Six failures traced to ambiguous parameter $3 type in completion SQL; one to a malformed dollar quote in the test trigger. Fixes authored; revalidation pending. Prior local smoke claims in this document are not independently reproducible in the current session and are not relied upon as evidence.

## M2 implementation checkpoint

Read-only Sheets Values client and provisional logical column decoder, comparison, event-time history reconstruction, and DB consistency inspection implemented. No live Sheets write adapter or credentials configured. Pending/DEAD histories are deferred rather than interpreted as missing rows. Incomplete histories must block orphan classification at the eventual orchestration layer. Quota and seat findings open existing CRITICAL review types; order totals and production MOCK counts are diagnostics only pending matching review case types (PRV-06 incomplete). No schema or producer changes. Full CI pending at this checkpoint.
