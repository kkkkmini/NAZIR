# F — Administrator rehearsal fixes

Candidate base: bbf8242. User reported 7 issues: hold countdown, seat reason, release, audit crash, pending seats not selected, expired pending orders, automatic selection.

- Admin hold countdown uses existing customer countdown and DB time. Active pending holds and protected confirming holds qualify for selection; no void ticket selection. Live refresh while visible.
- Existing order expiry lifecycle reconciles due orders on authenticated rehearsal reads only; bounded list/session scans and separate transactions preserve booking lock order. This is NOT an independent scheduler. Periodic expiry execution without browser, runner monitoring and costs still require separate verified deployment/configuration.
- Seat block/unblock receives reason, writes it in audit. Only proven operator blocks or approved reserve can reopen during sale; structural/unclassified blocked seats stay closed. No bulk approval flags changed.
- Audit supports system actor null and explicit safe seat status/reason projections, not arbitrary evidence or PII payloads.
- No production environment changes or migration. Actual browser/DB E2E and scheduler pending; existing stable deployment retained until CI review.
