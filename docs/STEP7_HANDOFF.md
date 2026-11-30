# Step 7 — audience order reads / integration handoff

Date: 2026-11-29. Branch: `gpt/nazir-step7-orders`. Base: `f2105eb825641f37b8ae4858e8c950903ebfb664`.

## Scope and status

Three new audience GET endpoints under `/api/v1`. Existing POST /orders, cancel, payment writes, schema, CI, UI and admin code are unchanged. First CI checkpoint `c7f5921`: check and db both successful; 968 unit / 847 DB tests passed, including 43 new unit and 8 new DB tests. Run: https://github.com/kkkkmini/NAZIR/actions/runs/46267875323. Subsequent enrichment commit must be validated by its own CI run; first checkpoint is not evidence of later code passing.

## Routes and authorization

| GET | Required credentials | Response (200) |
| --- | --- | --- |
| /orders?page=1 | BOOKING or LOOKUP | {orders, page, hasMore, serverNow, viewer:{purpose}} |
| /orders/{orderId} | same-subject BOOKING/LOOKUP OR exact order access session | OrderDetail |
| /orders/{orderId}/confirmation | same as detail | {orderId,status,confirmation: OrderConfirmation or null} |

Binding cookie `__Host-nz_bind` is mandatory, and every credential is hashed before DB lookup. Identity cookie `__Host-nz_idv`; order cookie name is `accessCookieName(orderId)` (existing Step 5 convention). ACTIVE, nonexpired session and matching binding required. List never accepts order cookie alone. An independently valid order cookie can authorize read even if identity session expired; it never authorizes writes or another order. Valid identity session is touched under existing Step 5 session lock; order access session last_used_at is touched under row lock. No TTL extension. No CSRF needed for GET; existing mutation endpoints remain authoritative. All responses no-store, no-referrer. Invalid input 400, missing binding/session 401, copied active token 401, unauthorized/nonexistent order with valid identity 404, DB busy 503 (existing Retry-After). Unknown errors generic 500. Do not treat a 401/404 as payment failure.

## Read DTO and frontend mapping

Each list row and detail:
- orderId, orderNumber, status (existing nine DB states, not client-derived), totalAmount (original order KRW), currency, holdExpiresAt, serverNow, createdAt, paidAt (nullable)
- showId, showTitle, sessionId, startsAt, venueName; also show:{title}, session:{id,startsAt}
- items: [{sessionSeatId,seatLabel,price,ticketNumber,ticketStatus}]; ticket fields nullable. Price is order-item snapshot, not current seat price.
- canPay, canCancel: server snapshot eligibility, true only for BOOKING owner. canPay includes PENDING, >=60s hold, sale open, ACTIVE holds and available seats, no confirm-started/succeeded payment. canCancel requires PENDING, live hold and no protected payment/hold. These are UI hints, NOT mutation authorization or guarantee of provider availability; real mutation checks repeat under lock.
- latestPayment: {paymentId,status} or null (created_at DESC,id DESC), internal NAZIR UUID, never provider key. For PAID, payment:{methodLabel,paidAt} from confirmed PRIMARY SUCCEEDED payment, otherwise null. message:null (no raw PG or admin reason). viewer:{purpose} (BOOKING / LOOKUP / ORDER_ACCESS for detail; no order-access list).
- Detail adds customer:{nameMasked,phoneLast4} or null, PAID only. Server decrypts only the needed encrypted columns after authorization; erased/invalid/unavailable key => null, never raw data. List never reads buyer PII. Header displayName comes from existing GET /identity-session, not from order DTO.

List page size 50, 1-based page up to 10000, deterministic newest created_at DESC, id DESC ordering. Offset pagination can shift if new orders are added between requests; refresh from page 1. Empty list returns serverNow.

Existing proposed frontend types are `src/server/orders/order-list-types.ts` and `order-types.ts`. Adapter required: list.orders -> items; item.sessionSeatId -> seatId (A4) or sessionSeatId (A3), item.seatLabel -> label; startsAt -> sessionStartsAt for A3. A4 holdExpiresAt can be mapped to null outside PENDING. Use response viewer purpose; obtain displayName separately via identity-session, and support null / ORDER_ACCESS without pretending there is a current identity. Never import server booking modules into client bundle. Frontend must wire real loaders separately; current dev-sample screens remain untouched in this branch.

Confirmation: PAID only; non-PAID returns null confirmation plus current status. Inside confirmation, items contains only ISSUED/USED (USED is not an unused admission ticket); VOID excluded. Missing/invalid tickets fail closed. validTicketAmount is sum of retained ticket prices, NOT net refund ledger. totalAmount always original order amount. Display them distinctly. Masked customer may be null after erasure; still show safe confirmation info rather than fabricate a name or phone. QR hashes, QR images, admission tokens, raw phone/name/email, payment key, merchant ref, admin notes are absent. This is a booking confirmation, not a gate pass.

PENDING after hold deadline remains DB PENDING until the actual expiry transaction; UI disables pay/cancel and uses serverNow and holdExpiresAt, re-fetches status; never synthesizes a terminal state. Step 6 owns payment polling endpoint and provider return/recovery. Step 8 owns actual refund state transitions; verify end-to-end partial/full refund integration after merging independent branches.

## Verification

- `tests/unit/order-read-access.test.ts`: cookie format/hash, ownership, purpose, fallback, deny and DB errors.
- `tests/unit/order-read.test.ts`: pagination parsing, all non-PAID statuses, VOID exclusion, invalid ticket/amount, masking and HTTP error caching.
- `tests/contract/schema/order-read.test.ts`: PostgreSQL using existing booking fixtures, LIST/detail, LOOKUP, binding, order access after identity expiry, revocation, empty list, 50-row pagination, protected payment, real Step 6 sale, ticket projection after VOID fixture.
- ORD-09/10/11, IDV-12/13 coverage via read tests; IDV-11 remains existing booking/payment mutation suites. Partial refund fixture validates projection, not Step 8 refund ledger. Dedicated concurrent revoke race and production NICE/Toss E2E remain integration checks.

## Integration cautions

No merge performed. Do not replace canonical API_SPEC/DECISIONS/TEST_PLAN wholesale from this branch: integrate the agreed DTO and test evidence when consolidating parallel branches. Policy choices not explicitly finalized in canonical docs: 50-row pagination, response DTO additive mapping, 200 status-only non-PAID confirmation, nullable customer on unavailable/erased PII, UI eligibility snapshot. Keep Step 6's payment status endpoint and Step 8's refund implementation authoritative. Frontend is not wired in this branch.
