# Step 6 — payments / integration handoff

Date: 2026-11-30. Branch `claude/nazir-step6-payments`. **Step 6 is NOT production-ready**: E-012 (webhook signing for 결제창형 MIDs) is unresolved and no Toss Sandbox run has been done.

## Units and status

| Unit | Content | Verified by |
|---|---|---|
| 1 | PaymentProvider contract, Mock (fault injection), pure Toss mapping | unit tests |
| 2 / 2.1 | Payment state machine (pure), A-055 / A-056 | unit + DB |
| 3a–3d | Tx1 (confirm entry), Tx3 (UNKNOWN), Tx2 sale / EXCESS / review cases, approval exceptions (MID, method, evidence) | real PostgreSQL |
| 4 | Payment start API (Q-011 60 s), `GET /payment-methods`, Toss SDK V2 window page | real PostgreSQL |
| 5 | Toss HTTP adapter, success return → Tx1 → confirm (outside tx) → Tx2 / proven failure / protected, fail return no-op, `GET /orders/{id}/payments/{paymentId}`, result page polling | real PostgreSQL + Mock / stubbed fetch |
| 6 | UNKNOWN recovery worker (`GET /internal/jobs/recover-payments`): Tx3 sweep, SKIP LOCKED claim + lease/fencing, `getPaymentByKey` → `applyApproval` / `settleProvenFailure` / reschedule, no give-up | real PostgreSQL + Mock |
| 7 | Verification and gates: divergent stale/new worker answers (RC-19/20), schedule semantics, E-012 re-check, this handoff. **No webhook route** (E-012) | real PostgreSQL + Mock |

**Never verified against a real Toss Sandbox** (this environment had no test keys and its network refuses api.tosspayments.com; a browser payment window is also needed). Every "Toss" test is Mock or a stubbed fetch built from the documented response shapes.

## Public / internal contracts (owned by Step 6)

- `POST /api/v1/orders/{orderId}/payments` (API §4.6), `GET /api/v1/payment-methods` (§4.6)
- `GET /api/v1/payments/return/toss/{success|fail}` (§4.7, §3.4 — fail writes nothing)
- `GET /api/v1/orders/{orderId}/payments/{paymentId}` (§4.8)
- `GET /api/v1/internal/jobs/recover-payments` (§4.10a, Bearer `CRON_SECRET`)
- Server modules other steps may call: `applyApproval`, `settleProvenFailure`, `markConfirmUnknown`, `runPaymentRecovery`, `TossPaymentProvider.getPaymentByKey`, `confirmIdempotencyKey`, `approvalPolicyFor`. All are idempotent and take the global lock order.
- Env: `PAYMENT_PROVIDER`, `TOSS_CLIENT_KEY` (gck), `TOSS_SECRET_KEY` (gsk), `TOSS_EXPECTED_MIDS`, `TOSS_VARIANT_KEY`, `TOSS_CONFIRM_TIMEOUT_MS`, `NAZIR_PAYMENT_METHODS`, `NAZIR_CARD_COMPANIES`, `NAZIR_PAYMENT_REQUERY_*`, `NAZIR_PAYMENT_UNKNOWN_ALERT_SEC`, `CRON_SECRET`.

## Integration tasks

- **Step 7:** replace `authorize()` in `src/server/payments/payment-status.ts` with Step 7's shared order-access module (adds the order-access cookie; Step 7 touches sessions on read, this endpoint does not). Do not duplicate Step 7's order list/detail. Renumber change-history rows of API_SPEC / DECISIONS / TEST_PLAN (all branches append rows).
- **Step 8 (admin / refunds):** admin recovery of UNKNOWN / REVIEW_REQUIRED needs Q-005 (evidence-based manual decision); `planFailure` refuses `ADMIN_EVIDENCE` until then. Review cases written by Step 6: `EXCESS_PAYMENT`, `AMOUNT_MISMATCH`, `DISALLOWED_METHOD`, `MERCHANT_ID_MISMATCH`, `APPROVAL_EVIDENCE_INCOMPLETE` (all CRITICAL, dedupe per payment). `payments.failure_code` holds the PG code or `REPORTED_<STATE>` only, never messages. An admin "REQUERY" can call `runPaymentRecovery` or `getPaymentByKey` + the same settlement functions. Refunds of PRIMARY / EXCESS are Step 8.
- **Step 9 (outbox / Sheets / PG reconciliation):** Step 6 writes `ORDER_PAID`, `ORDER_REVIEW_REQUIRED`, `ORDER_PAYMENT_EXCESS`; proven failure writes no outbox event (no type defined), expiry after failure writes Step 5's. Reconciliation can only look up by paymentKey (gsk cannot query by orderId). Register the recovery job with the shared scheduler (Q-038, target 1 minute) together with the expiry job; `vercel.json` was not changed here.

## Open decisions (not decided; recommendations from the integration session recorded, not adopted)

- Q-003 schedule: implemented as **relative delays after each lookup** (`0,60,120,300,600,1200,1800`, last repeats). The Q-003 text ("UNKNOWN 직후, 이후 +1분, +2분, +5분 …") reads as **offsets from entering UNKNOWN**; relative delays put the 7th lookup at ~68 min instead of ~30 min. Same values, different meaning — the user decides which; switching to cumulative is a small change in `requeryDelaySec`.
- No give-up (implemented). UNKNOWN info record / 10-min alert / 30-min `PAYMENT_UNKNOWN_PROLONGED` case / 24-h escalation: recommended, **not implemented** (only a `prolonged` count in the job summary). When adopted, write the case with dedupe `payment:<id>` through the existing open partial unique, no PG text or personal data.
- No confirm re-send for UNKNOWN / AUTH_ONLY (implemented, recommended).
- Q-038 cron 1 minute and `CRON_SECRET` required in staging/production: recommended, not enforced by the startup check.
- E-007 function duration (return route `maxDuration` 90, recovery 60).

## Before real sales (blocking)

1. E-012: a webhook signing key for the 결제창형 MID (Toss docs: 보안 키 "API 개별 연동 키에만 발급돼요"; gck/gsk sections list no 보안 키). Until resolved: no webhook route, no unsigned fallback, production Toss refused at startup.
2. Toss Sandbox runs SBX-00~ (payment window methods, success/fail params, confirm, paymentKey lookup of approved / AUTH_ONLY / EXPIRED payments — SBX-06/07, same idempotency key, `mId`, `method`/`easyPay` shapes vs the pure mapping, decline codes).
3. Decisions Q-003 (schedule meaning, alerts/case), Q-005, Q-038, E-007; scheduler registration with Step 9.
4. Real order-creation UI wired to the payment page (frontend session); Step 7 access module integrated.
5. Known flaky unit test BOOT-05 (fix exists on another branch, not imported).
