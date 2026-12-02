# Track F verified checkpoint — 2026-12-01

> 2026-12-02: 10매 정책 후보 `30cb340` 검증 완료 후 통합 브랜치로 fast-forward. 최신 운영 보완은 [F_BATCH_20261202](F_BATCH_20261202.md) 참조. 본 문서는 과거 기준점 보존용.

## Existing policy baseline
Integration commit `231147bd06f9bbd8e2096e4dceaebac287f381ee`: CI run [46672626902](https://github.com/kkkkmini/NAZIR/actions/runs/46672626902), complete success, 1,189 unit + 1,010 PostgreSQL tests. This is a verified code checkpoint, not launch approval. Ordinary seat refund composition is gated on trusted PG cancellation evidence and paper-ticket intake checks; strict MFA preview requires enrollment and explicit enablement; Sheets history verification and masked monitoring are implemented, but external delivery is not connected.

## Separate policy candidate
Branch `track-f/order-limit-10` from that checkpoint. C approved a maximum of ten seats per order, no cumulative identity/session ceiling, one active order and seven-minute hold unchanged. Preserve nonnegative purchase counters and serialization; retain old seat_limit only as historical metadata, NULL for new rows. No sentinel "unlimited" cap. The migration renames the session field to max_seats_per_order, fixes its value at 10, widens counted_seats to integer and adds an order-item insertion guard. Old application binaries are incompatible with the new schema; coordinate migration and deployment, do not roll back to old cumulative policy after >4 purchases without a separately approved plan. No shared database migration or production activation in this work.

API: catalog maxSeatsPerOrder replaces maxSeatsPerIdentity. /my-quota legacy seatLimit/remaining are per-order ceiling (10); countedSeats remains accounting, not a subtraction. activeOrderId continues to block a second active order. A/B/E must verify consumer compatibility and regression tests. Refunds still use the Phase 1 full eligible refund policy, including up to ten items; differentiated fees are Phase 2 only, no activation or publication before legal review.

## Remaining launch gates
- Exact candidate CI and independent QA; review concurrency/10+10/11-seat rejection, cancellation, refunds, consistency and frontend contracts.
- Trusted PG cancellation and transaction-report adapters, actual payment certification and webhook security; onsite paper-ticket intake verification.
- Identity-verified lost-device MFA recovery and controlled initial provisioning; no bypass.
- Global Sheets delivery, real marker/transport verification, durable reconciliation/alerts and scheduling; no real external send in this work.
- Preview migrations (existing pending migrations plus candidate only after review), actual environment validation; approved Prisma CLI connectivity remains unavailable. Do not use ad-hoc SQL or new billable resources to bypass.
- A/B/D/E integration and production gates, legal review; no main merge or production deployment.
- December 12 internal checkpoint / tentative publicity launch; December 25 tentative ticket opening, not confirmed.
