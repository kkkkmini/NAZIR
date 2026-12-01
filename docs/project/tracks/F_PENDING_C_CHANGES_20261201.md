# Track F — historical intake and impact map (2026-12-01)

**SUPERSEDED IN SCOPE:** Track C approved release scope at `9514a64d` in [C_POLICY_CHANGE_20261201.md](C_POLICY_CHANGE_20261201.md). Max 10/order, no cumulative cap; full-price refund capability remains Phase 1; fee calculation AND settlement deferred to Phase 2. Internal target tariff is not legally approved for publication or charging. The following original intake is retained as history; do not interpret its proposed manual fee or pending approval language as current policy. F finishes current baseline before separate quantity-policy implementation.

Status: **PROPOSED / NOT APPROVED FOR IMPLEMENTATION**. This is a Track F intake and preliminary impact map, not a revision of canonical policy. Keep current implementation, migrations and expected tests unchanged until Track C sends approved detailed policy. Continue current-policy integration work and verification. Do not treat passing CI as completion of integration audit or launch readiness.

## Stable verified checkpoint
- Integration code `c3664209676f30f6f0740ca74c061e3b43a4925c`, CI [46658718313](https://github.com/kkkkmini/NAZIR/actions/runs/46658718313): check and PostgreSQL jobs successful, 1183 unit + 1005 PostgreSQL tests.
- This checkpoint precedes the new policy changes; it is not yet the final integration acceptance baseline. No shared DB migration or external activation is implied.
- Track B independently prepares actual schedule/venue/seat/price/operating data. Track A resumes Thursday (2026-12-03). Track C owns policy approval. Track F owns impact analysis and later separately approved code change; coordinate frontend and QA after the approved contract.

## Pending Phase 1 proposals (not implementation authorization)
1. Remove the four-seat cumulative limit for the same identity/session. Whether a per-order technical limit, active-order restriction, anti-abuse budgets or other safeguards change is not decided by this proposal.
2. Investigate legally compliant differentiated cancellation fees. Initial direction: administrator manually calculates the applicable refund amount; no automatic fee calculation in Phase 1. Track C must determine legal requirements, deadlines, calculation basis, rounding, zero-refund cases, partial/full cancellation semantics, evidence, customer disclosure and permissions before changes.
3. Onsite sales and complimentary tickets: manually operate separately reserved seats; no automated onsite/comp administration. Need approved inventory isolation and release rules.

Phase 2: student/group and other discounts; automated fee calculation; QR and check-in; onsite sales and complimentary-ticket automation; proxy booking and ticket transfer.

## Preliminary impact map, to complete during integration audit

| Area | Verified code locations and candidate impact |
|---|---|
| DB quantity | `prisma/migrations/20261116140100_integrity_constraints/migration.sql` has session maximum 1..4, quota seat_limit 1..4 and counted_seats <= seat_limit; inspect `prisma/schema.prisma` and SMALLINT capacity, existing quota snapshots and migration compatibility. Preserve nonnegative counters, FK and quota lock semantics. Do not remove quota row just because business cap changes. |
| Order and API | `src/server/booking/create-order.ts` request bound and remaining-seat rule; `quota-read.ts` seatLimit/countedSeats/remaining, `/api/v1/sessions/{sessionId}/my-quota`, booking/order read contract and UI `src/components/seats/seat-picker.tsx`, `use-seat-selection.ts`. Inventory, all-or-nothing locks, idempotency, active-order rules, payload/transaction capacity and rate limits require separate review. |
| Payment / lifecycle | Review `order-lifecycle.ts`, `expiry-job.ts`, payment Tx1/Tx2/Tx3, state machine, seat holds, ticket issuance and consistency checks for fixed bounds or scaling assumptions. Never alter historical money or ownership. |
| Refund quantity / amount | `src/server/admin/refund-request.ts` max four refund items and full-price equality; `settlement.ts` max four items, equality of item price/amount, quota return and full-money condition for REFUNDED. A cancellation with fee retained could void all tickets without all money being refunded; explicitly decide status/ledger treatment rather than equating ticket cancellation with money refunded. Review immutable refunds and sum constraints, approval amount binding, PG exact cancel evidence, zero/partial fee cases, rounding and historical snapshots. |
| Outbox/Sheets and reporting | `settlement-snapshot.ts`, `settlement-event.ts`, `projection.ts`, consistency and V2 Sheets contracts: distinguish original seat value, canceled seats, actual refunded money, retained fee, remaining valid tickets; maintain event version history and immutable records. |
| Tests | Schema manifest/constraints, create-order and quota/expiry/concurrency, payment-start/confirm/recovery, order-read, admin refund-review/settlement/lookup, consistency, outbox projection and frontend seat-selection. Add new-policy tests only after approval; current-policy expectations remain unchanged. |
| Onsite and complimentary | Track B/C must establish which seats are reserved and how manual allocations are reconciled. Evaluate existing blocked-seat state/permissions and audit; never implicitly reopen reserved seats or conflate online SOLD with an invitation without approval. |

## Sequencing and gates
1. Continue existing integration and audit on the current approved policy, with exact HEAD CI and documented open gates.
2. Freeze and record an acceptance checkpoint only when existing integration verification is complete; do not conflate it with launch readiness.
3. Await Track C approved detailed policy; create separate change work, explicit migration and API contract, tests and A/B/E handoff. No pre-emptive code changes.
4. Re-verify new-policy code and external readiness (Preview migrations, real PG/NICE/Sheets, admin MFA/onsite refund evidence, scheduling, independent QA and legal/policy approval) before launch. No Production activation under this intake.
