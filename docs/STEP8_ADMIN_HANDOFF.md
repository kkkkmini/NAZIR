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

## Unit 5–6 independent checkpoint (draft, not deployed)

- `POST /orders/{id}/refunds`: requires administrator cookie, existing CSRF and `Idempotency-Key`. Body follows API_SPEC §5.3. The response is 201 `{id,orderId,paymentId,refundType,totalAmount,status:"REQUESTED"}`. Owner scope is admin ID, route scope includes order ID; shared 24-hour idempotency helper stores the parent ORDER reference plus the refund response. This is a proposed contract, not a final policy.
- Refund money is exact; role must match, payment must be SUCCEEDED, cumulative completed + in-flight + new cannot exceed approval. If the refunded counter disagrees with completed records, refuse. SEAT requests must belong to a PAID order's primary payment, each item must have an ISSUED ticket and SOLD seat still owned by it. Until fee/used-ticket policy is decided, full item price only, used/void tickets rejected. No ticket, seat, order, quota or payment mutation occurs. Notes must not include personal information.
- `POST /refunds/{id}/withdraw` with `{reason}`: only REQUESTED with no PG execution markers. Repeated WITHDRAWN returns unchanged. Actual PG execution before record is an operational risk; do not withdraw after external execution. PG verification is not implemented yet.
- `POST /review-cases/{id}/actions`: implements ACKNOWLEDGE for INFO cases with reason; other documented actions fail closed (503 after auth/role check). FULFILL and *_WITH_EVIDENCE require SUPER_ADMIN. No arbitrary update, manual payment confirmation or seat release. Assignment not implemented (not in current action contract).
- `REFUND_NOT_ELIGIBLE` 422 with stable reason; provisional error not added to shared API catalog.
- BOOT-05: reject noncanonical Base64URL MAC encodings; shared hmac.ts minimal fix requires coordination with other branches. Regression enumerates all 64 last characters for 64 messages.
- Blockers: Step 6 authoritative recovery service and normalized cancel evidence (`cancels[]` with amount/status/id), Q-003/Q-005, Q-012, Q-015 and fee/used-ticket policy. No PG execution, refund completion, outbox event, quota/seat/ticket release implemented in this checkpoint. Production remains gated.

## Verification foundation (third checkpoint)

- Internal `recordPgExecution` records only REQUESTED → VERIFYING and audit, with order/payment/refund locks. No public endpoint is connected until the server-side PG lookup is available. Same execution record can replay without duplicate audit; other changes fail closed. Unique provider refund IDs still need domain error mapping at integration.
- `assessCancelEvidence` accepts only a server-normalized observation (not client input); checks provider, merchant verification, payment key, merchant ref, currency, positive exact amount, unique successful cancel ID, and IDs already linked elsewhere. Explicit operator selection is necessary even for a single candidate. Missing/mismatched/unavailable evidence remains pending; MATCHED is only a candidate for a later atomic settlement transaction, not authorization to complete. The final transaction must recheck identity and ledger under locks. No PG adapter or automatic cancellation is added.
- `releaseEligibility` is a conservative pure preliminary guard for the CONFIRMING-hold + EXCESS approval recovery path; it intentionally excludes other recovery cases. No RELEASE_SEATS execution is connected, and no quota/seat/order/financial mutation is performed.
- Q-012, Q-015, Step 6 lookup/settlement and Step 9 outbox contract remain unresolved. Neither production auth nor refund completion is enabled.

## 2026-11-30 integration checkpoint
Inspected Step 6 `da246eb7` and Step 9 `53e9d7d7`. Step 6 worker has private claim/reschedule/requeryOne, uses leases and existing applyApproval/settleProvenFailure. Do not reset next_requery_at while a worker may own the lease; a targeted manual-requery interface with shared fencing is still needed. Existing getPaymentByKey returns normalized approval/reported state but not cancel facts. Step 6 should provide a server-only merchant-verified cancel lookup port (provider + paymentKey + merchantRef + currency + individual transaction ID/amount/final state); no client-supplied evidence or raw PG payload. Step 9 projection accepts only existing six ORDER events; new refund/release events require agreed event-time fields/version semantics before final writes.

Added internal refund lookup orchestration `lookupRefundEvidence`: checks administrator before lookup, calls an injected server-side port outside the transaction, rechecks same administrator/session and locked order/payment/refund snapshot, rejects stale or already-linked cancel IDs, records explicitly selected verified ID and audit atomically. A repeat never writes another audit. No HTTP route or production adapter; selection does not settle a refund. Unique constraint remains final cross-order guard; map conflict after rollback during integration. Refund completion and RELEASE_SEATS are still blocked by the provider/event contracts and policy. Unit tests included; CI status must be checked against commit.

## Pre-merge settlement checkpoint (2026-11-30)

- `settlement.ts`: independent, internal READ COMMITTED kernel. Caller must authenticate/authorize in same transaction, supply a fresh trusted provider observation, explicit seat-return policy and transaction-bound durable event sink. No production caller or external route added. Locks quota → order → payments → refunds → sorted seats → holds → tickets. Verifies selected cancel ID, merchant/payment/currency/amount, reserved/completed amounts, seat ownership, converted holds and unused tickets; preserves converted hold history and derives quota from completed refunds. All writes including event and audit roll back together. Both partial/full seat refunds and excess refund use same kernel; order only becomes REFUNDED when all approved money is accounted for and all sold items refunded (or UNFULFILLED). Replays no duplicate writes.
- Conservative deviation: if seat ownership, used ticket or ledger is inconsistent, refuse all local settlement and retain VERIFYING; operator needs reconciliation and a safe review-case persistence path before production. No automatic seat resale policy selected; Q-012 explicit configuration required. No cancellation fee policy or used-ticket refund assumed. RELEASE_SEATS supports only confirmed excess approval + CONFIRMING holds, no unresolved attempt or tickets; retains existing review cases for excess settlement. Other paths (ACTIVE hold, no approval, late approval after prior refund) need Step 6 coordination.
- Proposed GET /admin/audit-logs: bounded metadata-only list, filters adminId/targetId/action, SUPER_ADMIN only provisional Q-015. No raw notes, PII, IP, user agent or JSON returned. No common API_SPEC changes.
- Tests use a test-only transactional outbox sink. Before activation Step 9 must approve event names/payload/version semantics; do not run test vocabulary through Sheets. Actual PG cancellation lookup, targeted manual recovery, event sink wiring, production MFA, operational permissions/rate limits and end-to-end integration remain gates. No schema changes. No other branch changes.
