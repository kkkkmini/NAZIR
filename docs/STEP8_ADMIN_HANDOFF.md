# Step 8 Admin — provisional interface handoff (local checkpoint)

Baseline: Step 8 remote `467a5e934baaed4f8b6879e4b54e521c0c339df2`, first CI check/db successful. This note is a draft, not a replacement for API_SPEC or DECISIONS.

All endpoints are `/api/v1/admin/...`, authenticated with `__Host-nz_admin`; current implementation rejects staging/production until Q-015 is resolved. POSTs use existing browser binding and CSRF. Responses no-store, errors follow existing envelope. No frontend changed.

| Method | Path | Response |
|---|---|---|
| GET | orders | items, limit, offset, hasMore; masked buyer name/phone, orderNumber, sessionId, status, totalAmount, currency, createdAt, holdExpiresAt, paidAt |
| GET | orders/{id} | order plus items (seat/hold/ticket), payments, refunds, logs |
| GET | payments | paginated payments; no PG payment keys, raw response, return nonce |
| GET | payments/{id} | payment and normalized status logs |
| GET | refunds | paginated refund metadata |
| GET | review-cases | paginated case metadata |
| GET | review-cases/{id} | case metadata only; raw detail/resolution note withheld pending redaction policy |
| GET | sessions/{id}/seats | session metadata and seats (physical status, displayStatus, holdStatus, holdExpiresAt, hasLiveHold) |
| POST | session-seats/{id}/block | {id,status,changed}; empty body or {} |
| POST | session-seats/{id}/unblock | same |

Lists: limit 1–100 (default 50), offset 0–10000 (default 0), exact status filter; orders: exact orderNumber and sessionId; other lists: orderId; payments: role; cases: severity. Unknown and duplicate filters rejected. Sorting createdAt DESC, id DESC. Monetary amounts are decimal strings (exact BigInt), timestamps ISO JSON serialization. No PII search, no raw PII. Read detail uses multiple READ COMMITTED statements, not a point-in-time snapshot; must not use it as authorization to mutate. Mutations re-check state independently.

Seat block: if an expired PENDING ACTIVE hold exists, authenticate, call Step 5 expireOrder in a separate transaction, then reauthenticate and lock seat; refuse ALL live holds, even expired ones still ACTIVE, and all SOLD seats. CONFIRMING remains protected. Repeat target status returns changed:false without duplicate audit. Actual seat update, seat status log, admin audit in same tx. Conflict: INVALID_STATE_TRANSITION (409) reason LIVE_HOLD or seat status. No sales-status mutation (not defined by current API_SPEC §5.2).

Open: Q-015 MFA/roles, rate limits, safe review detail projection, seat action reason policy, sales control API contract, real PostgreSQL race tests and full CI. Step 6/9 recovery/refunds/outbox integration out of this checkpoint.
