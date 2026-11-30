# Step 9 — preview Sheets pilot recovery checkpoint

Base 1dd7cc5 (CI run 46268184448 passed check and db). The prior detached commit chain b07513e, 84682fb, 78b7b73 could not be fast-forwarded and some objects returned inconsistent read errors. Reconstructed the pilot in a fresh tree based on the last verified branch head. No force push, merge, shared configuration, domain producer or schema changes.

## Live evidence (connected Google account, not NAZIR server)

Dedicated TEST sheet with Orders tab, 12 provisional headers, 1000 rows including header. Synthetic row write/read/delete succeeded. A batch containing a duplicate named range rejected the full update. Two connector requests submitted together with an identical name and a 67-character explicit ID yielded one success and one 400; only the first value was present. All probe markers and values were removed. Requests may have been serialized by the connector; this is not proof of concurrency guarantees or production readiness.

## Pilot contract

- GoogleServiceAuth: injected service-account credentials, RS256 assertion, Sheets-only OAuth scope, cached/coalesced token refresh, sanitized errors. Do not place credentials in source, chat, or logs.
- PilotGoogleSheetsAdapter and GoogleSheetsAtomicTransport: fixed row slot from global sequence offset, permanent slot marker and event marker, deterministic patch digest, atomic marker + literal-cell batch, readback after ambiguity, gap/conflict/stale-version guards.
- Preview/test only. No public route or Cron registration. No production activation. Named range metadata grows per event. Capacity, retention, rotation, quota, raw-grid exclusive ownership, protection from edits and true concurrent live tests are gates. Never delete individual event markers or sort/insert/delete machine rows.
- Unit tests authored with injected fetch and store, including delayed old request; CI must verify exact branch SHA.

## User-dependent steps

1. Enable Google Sheets API in dedicated Google Cloud project. Create preview service account with no broad Cloud project role for Sheets access. Share only the TEST spreadsheet with service account as editor.
2. Use runtime secret UI for preview-only service credentials. Proposed names: GOOGLE_SHEETS_CLIENT_EMAIL, GOOGLE_SHEETS_PRIVATE_KEY, GOOGLE_SHEETS_SPREADSHEET_ID. No secrets in GitHub or chat. Prefer managed identity if practical.
3. Confirm isolated preview database sequence boundary, fresh empty sheet and capacity (999 order slots for 1000 grid rows). Do not guess offset from calendar date; sequence is global. Establish stable row locations and prevent human edits. Runtime composition and schedule require coordination (Q-038). 
4. Verify actual token + read, then controlled DB order -> outbox -> worker -> Google Sheets, replay/timeout/delayed concurrency and domain isolation. Check marker and row evidence; document results. Do not route production data or claim real worker E2E until observed.
5. E-011/Q-014 remain open: final columns, access, retention and operator view. PG reports and review mapping remain separate integration gates.

## Manual Preview checks

- `POST /api/v1/internal/jobs/sheets-preview-smoke` accepts a bearer credential from the branch-scoped Sensitive `NAZIR_SHEETS_SMOKE_SECRET` (32 characters minimum). It requests a read-only Google token and reads only `Orders!A1:L1`. A successful response reports the two stages without returning token or cell data. Redeploy Preview after configuring the variable.
- The write check uses `POST /api/v1/internal/jobs/sheets-preview-order` with a distinct branch-scoped Sensitive `NAZIR_SHEETS_PILOT_WRITE_SECRET`. Enable it only after confirming isolation, permissions, a dedicated grid and sequence boundary. It requires `NAZIR_RUNTIME_ENV=test`, `NAZIR_SHEETS_PILOT_WRITE_ENABLED=true`, the exact pooled endpoint and database in `NAZIR_SHEETS_PILOT_DB_HOST` and `NAZIR_SHEETS_PILOT_DB_NAME`, and the verified spreadsheet ID in `NAZIR_SHEETS_PILOT_APPROVED_SPREADSHEET_ID`.
- Configure `NAZIR_SHEETS_PILOT_TAB_ID`, `NAZIR_SHEETS_PILOT_ROW_CAPACITY`, `NAZIR_SHEETS_PILOT_FIRST_SEQUENCE` and the synthetic order UUID in `NAZIR_SHEETS_PILOT_ORDER_ID`. Each authorized request processes at most one due event for that order. Check the database status and the matching sheet slot and markers before issuing another request. Keep the write switch disabled outside the controlled pilot.


## Integration Preview migration (Track F, 2026-11-30)

The official integration branch is eligible only with VERCEL_ENV=preview, VERCEL_GIT_COMMIT_REF=claude/nazir-integration and explicit NAZIR_SHEETS_INTEGRATION_PREVIEW_ENABLED=true. The legacy Step 9 branch remains eligible for the existing pilot. The integration smoke additionally requires GOOGLE_SHEETS_SPREADSHEET_ID to equal NAZIR_SHEETS_PILOT_APPROVED_SPREADSHEET_ID before Google access. Existing write guards remain, and the worker also checks its order argument against the configured synthetic order UUID. No runtime environment values are changed by this code. Keep writes disabled until Track D verifies isolation and receives approval. No production activation or public sharing.
