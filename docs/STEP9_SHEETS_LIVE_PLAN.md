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
