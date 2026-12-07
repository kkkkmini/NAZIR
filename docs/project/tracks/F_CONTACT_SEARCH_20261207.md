# F — rehearsal order contact search (2026-12-07)
- Single order search input. Exact order number uses existing GET; contact/partial number search uses CSRF-protected POST and ephemeral client state.
- Only approved director SUPER_ADMIN under exact isolated rehearsal gate; only MOCK-verification orders, bounded 5,000 candidate rows with fail-closed overflow. Filter before pagination. No plaintext search index or query persistence; audit access counts only, rate limited per admin. No new migration.
- Production search is NOT enabled: evaluate keyed exact/partial search index, erasure/key rotation, performance, access policy and audit before activation.
- Existing expiry job is unchanged. Browser-independent scheduler remains a deployment/runner decision; no new paid resource or production change.
