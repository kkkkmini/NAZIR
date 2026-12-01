# Track F — integration completion backlog

Baseline: aa4b26d (CI 46427581163 success), integrated Step 1–9 code at 6eeac1e (1121 unit + 953 DB). Initial source audit, not a completed QA audit or production approval.

| ID | Work | Evidence / gate |
|---|---|---|
| F01 | Quota read API | API_SPEC §4.3 existed, route absent; BOOKING-only read and DB tests authored; CI 46430283651 success |
| F02 | Integration Sheets Preview guard | hardcoded legacy branch; explicit integration opt-in, approved target, existing auth/DB/write gates retained; CI 46430283651 success |
| F03 | Producer/projection contract | records.ts emits 3 payment events; projection.ts accepts those and 3 Step 5 events. NORMAL_REVIEW fixed; 7 persisted-history tests including SQL worker pass at 1bd1a9d; remaining excess paths need coverage |
| F04 | Refund and review settlement events | settlement.ts requires durable event sink, REFUND_COMPLETED/REVIEW_SEATS_RELEASED not supported by projection; C policy approved d2bc218; exact versioned physical contract and atomic settlement wiring pending |
| F05 | Admin refund execution/verify and review actions | pg-executed route added with SUPER_ADMIN gate; verify route absent; recovery-route.ts only ACKNOWLEDGE wired; provider evidence and Q-005/Q-012/Q-015 gates |
| F06 | Admin Outbox DEAD list/retry | API_SPEC routes absent; requeue must preserve ordering, audit, lease fencing, attempt history; operator policy approved d2bc218; retry constant authored; manual replay persistence pending |
| F07 | Recovery, scheduler and consistency | expire/recover routes exist, outbox operations unwired; Q-003/Q-038, E-007, production MOCK review mapping; no schedule activation without approval |
| F08 | External security and payment branch integration | E-012 blocks webhook and production Toss; reconcile G's unpushed work before merging; no unsigned fallback |
| F09 | Other launch blockers | Q-035 failed-request rate limit, Q-037, runtime/DB migration/security, Step 10 and public API/frontend integration audit; verify scope against latest docs |
| F10 | Full integration / Go-No-Go | D actual external validation, A/B/G results, E independent QA, C policy; separate production approval |

A/B/C/G continue. C prioritize blocking policy decisions. D preparation only (provider contracts, credentials/permissions, environment design); defer shared runtime activation and actual integration until F hands off stable interfaces, except G's isolated payment work. E test plan/criteria only until F and D integration baseline; F owns incremental regression tests. No automatic cross-chat synchronization; GitHub is shared source of truth.

Branch retention: keep Step 9 until pilot migration verified; preserve active/unique Claude work and Track B/D. GitHub connector lacks branch-delete action; no deletion performed. Recheck tips/ancestry and active sessions before deletion through an authorized Git client.

2026-11-30: Verified baseline `1bd1a9d` CI 46435733421: 1136 unit + 963 DB, check/db and Vercel success. Track C d2bc218 copied into integration and canonical policy appended; this batch not yet verified. No production activation. CI list via GET /repos/kkkkmini/NAZIR/actions/runs?branch=claude%2Fnazir-integration, then jobs/logs for exact HEAD. Do not confuse PR-only workflow lookup with push history.

2026-11-30: bffac29 verified CI 46438312567 (1137 unit + 963 DB). C 4dc7e23 copied and additional approved decisions appended. F04 isolated cumulative settlement snapshot and tests authored; no writer/worker or settlement runtime event activation. Remaining: all producer paths, physical v2 header/transport and replay migration, atomic wiring, partial refund/duplicate tests; onsite paper verification gate before ordinary refund/release. No QR feature needed for Phase 1. F05 approval and trusted PG verification/MFA remain; F06 manual replay persistence remains.

2026-11-30: 519d345 CI 46440242014 success (1146 unit + 965 DB). C 6afd962 seller dependency recorded; launch only. F04 v2 settlement event sink, projection and explicit optional v2 22-column reader/writer/transport implemented and tests authored. Legacy pilot remains v1 by default. No runtime switch, no live settlement wiring. Migration/replay of earlier events and full producer coverage remain; do not reset SENT markers or mutate original history. F05/F06 remain open.

2026-11-30: f991d75 CI 46441177741 DB success, check failed at TypeScript test row typing only. Corrected query generic; explicit schema passed to read-only Sheets reader. Track D b39f88f confirms TEST connector probes and Preview credential metadata, not server runtime auth/write; no production Sheets activation. Continue isolated v2 validation before D handoff.

2026-11-30: C final handoff 9f9a9f0 copied, legal draft remains draft. F06 internal DEAD list/requeue kernel and unit tests authored; previous cycle counter/failure preserved in immutable admin audit, no payload/version changes, malformed events denied. Actual admin routes, DB audit constraint validation, complete per-attempt history and incident resolution remain gates; not activated. bdef703 CI 46441827620 observed in progress before batch. No production changes.

2026-11-30: bdef703 CI 46441827620 success. F06 authenticated DEAD list/retry routes wired to local/test admin gate; sanitized failure code, transaction/audit and DB test authored. Prior cycle audit is not full attempt history; incident closure remains open. Q-013 approved administrator login limits wired to existing limiter. Production admin MFA gate unchanged. No real provider calls or production activation.

2026-11-30: 0714ad0 DB passed; check failed only because old admin rate default test expected unconfigured policy. Updated that assertion. Q-035 independent IP/validated BOOKING session request counters added to app route outside booking tx; existing success counters retained; route/DB abuse tests still needed. RFC6238 TOTP primitive with reference vectors authored; no enrollment/session gate changes. No production activation.

2026-11-30: 7d83a34 CI 46443151401 success. Q-003 default intervals corrected to cumulative targets (actual scheduling includes processing delays); Q-012 conservative sale-state guard added to settlement, tests for CLOSED/CANCELED/PAUSED. Session sale-state changes racing settlement still need explicit common lock design; paper eligibility and live settlement API remain gated. No production activation.

2026-12-01: 74395ab CI success; 802dc8d refund approval and PG execution prerequisite CI success; b8f2c1c MFA encrypted envelope/counter migration DB contract failure fixed by 6a15a77 (CI 46631196946 success). MFA login/enrollment/recovery runtime still unwired. See tracks/F_SESSION_HANDOFF_20261201.md for current completion gates and execution instructions. No production changes.


### 2026-12-01 Track F continuation (verification pending)
- `6d2351f` connects TOTP counter consumption, MFA-marked session insertion and audit in one transaction for local/test only. `NAZIR_ADMIN_MFA_KEY` optional dedicated base64url key in local/test; enrolled accounts cannot log in without valid key and code. Staging/production remain disabled. Enrollment, recovery/rotation and full revocation workflow remain open; no operational activation.
- This batch adds an internal excess-only settlement composition using fresh provider observation outside the transaction, fresh administrator authorization, selected cancellation/amount/executor guard under global locks, and atomic v2 event append. No live provider/HTTP route or ordinary seat refund activation. Tests authored; exact HEAD CI still required. Pilot Sheets remains v1; migration/replay and onsite ticket evidence remain open.

- Verified previous batch `cc21fa8` CI 46633489739 and `6d2351f` CI 46633230929 both success. Added internal local/test self enrollment/rotation with password, new TOTP proof and old TOTP for rotation, atomic secret/counter update and all-session revocation/audit; no enrollment HTTP ceremony, identity recovery or environment activation. Added refund verify HTTP adapter and strict body; app provider remains null until trusted cancellation adapter approved; excess-only settlement path, ordinary seat settlement stays blocked. New CI pending.

- `f6aaeb6` verified CI 46634181898 success. F07 worker now computes absolute requery offsets from UNKNOWN onset, skips missed repeating slots and preserves lease fencing; delayed finite slots remain immediately due. F06 successful fenced delivery/supersession resolves the associated OUTBOX_DEAD incident atomically; approved 8-attempt policy tested through isolated DB worker with mock mirror. Pilot config unchanged; durable attempt history and scheduler/alerts remain open. New exact HEAD CI pending.

- F06 adds append-only outbox_attempt_logs migration and DB-atomic claim/lease-expiry/retry/dead/delivery journal, with no PII or provider payload. Previous historical attempts are not reconstructable; existing event and manual-cycle audit unchanged. No FK by design so journal survives event retention; runtime/preview migration not applied. CI pending.

- `56f4a37` CI 46635025259 success. F07 recovery now opens deduplicated CRITICAL PAYMENT_UNKNOWN_PROLONGED review after 30 minutes under quota/order/payment locks; returns 10-minute and within-24h alert eligibility counts (diagnostics only, not delivery or persistent alert dedupe). No order/hold state change or cron activation. Tests authored; CI pending.

- Preview migration authorized by user after successful exact-HEAD CI; Production excluded. Live read-only inspection confirms Neon project nazir-preview / database nazir_preview_test has 6 applied migrations, no failed rows. CI 46635416848 failed only DB-02 journal timestamp default; corrected to CURRENT_TIMESTAMP to conform to repository contract, before shared application. Current full CI required before Preview deploy.

- CI 46635611923 also found missing PAYMENT_UNKNOWN_PROLONGED in payment-domain review type/severity mapping; added it to existing mapping (DB vocabulary already includes it). Fixes both typecheck and review insertion failing on undefined severity. No preview write yet; wait for exact-HEAD CI.

### 2026-12-01 Step 6 선별 통합

- F08 기준점: integration `7e4efe6`의 CI 46636260180은 DB 통과, 단위 테스트의 장기 UNKNOWN 심각도 기대값 1건 실패. 보존 HEAD `cdcda36`의 CI 46635592445는 check/db 성공. 보존 브랜치의 테스트 결과는 통합 검증에 합산하지 않는다.
- 결제 시작 최소 90초, 주문·세션 한도, 불변 카드/간편결제 목록 스냅샷을 통합 코드에 반영했다. 신규 migration의 순번은 기존 MID/MFA/Outbox migration 이후다. 스냅샷이 없는 이전 승인 건은 수동 검토가 필요하다.
- Toss success에 nonce 대조와 Tx1 전 조회를 연결했다. 조회가 불가능하면 nonce가 일치해도 진행을 보류한다. `EXPIRED_PAYMENT` 직후 거래가 일치하는 `ABORTED`만 확인된 만료 증거로 사용한다. 실제 모바일/간편결제 앱 복귀와 기존 결제창 종료 확인 후 Preview에서 nonce 필수 설정을 검증한다.
- API 경로, `NAZIR_PAYMENT_METHODS`, `NAZIR_CARD_COMPANIES`, `TOSS_VARIANT_KEY`, Step 7 주문/결제 조회, Step 8 환불·EXCESS, Step 9 Outbox 스키마는 통합 브랜치 기준을 유지한다. 프론트 계약은 API_SPEC §4.6–4.8을 따른다.
- F07/F08 남은 검증: 상태 기반 승인 재시도와 만료 probe의 기준 시각은 인증 시각 검증이 선행되어야 한다. 현재 Tx3·UNKNOWN 일정·임대와 일정 갱신 fencing을 유지하고, NOT_FOUND에서는 재전송하지 않는다. Toss의 단독 ABORTED/EXPIRED 관측은 UNKNOWN을 유지한다. 대사 초안의 두 테이블, local/test Mock 결제창, 웹훅 없이 운영할 조건과 스케줄·알림은 후속 검토 대상으로 남긴다. 카카오페이의 지원 코드는 local/test에서만 명시 설정할 수 있다. 공용 환경 활성화는 계약과 검증 이후 진행한다(Q-017).

- 대사 초안의 `payment_reconciliation_state`는 기한 만료 뒤 이전 작업자가 새 임대를 해제하거나 체크포인트를 덮어쓸 수 있다. `payment_reconciliation_findings`의 중복 제거 키는 결제사/상점 범위를 포함하지 않고, 조회는 PG 키와 가맹점 주문번호 중 하나만 일치해도 행을 선택한다. 통합의 `outbox/pg-reconciliation.ts`는 두 식별자가 같은 행인지 확인하므로 이 규칙을 후속 거래 원장 어댑터에도 적용한다. 거래 목록과 취소 금액은 상점 테스트 키로 확인한 후 스키마를 확정한다.
- 보존 Mock 결제창의 거절/타임아웃은 프로세스 공용 호출 순서 큐를 사용한다. 동시 체크아웃 간 결과 혼선을 막으려면 해당 결제 키에 테스트 결과를 귀속시켜야 한다. 웹훅 대안 플래그는 실제 스케줄 실행·실패 알림을 확인하지 않으므로 E-012 및 운영 기동 검사를 유지한다.

- Exact integration `e443198` CI 46639928118 success verified. Preview target still requires 7 pending migrations; no shared DB write because direct guarded Prisma execution unavailable in this session (container DNS unavailable, no existing Vercel sandbox; no new billable resources or fabricated migration ledger). F09 Q-030/Q-032/Q-033 implemented read-only CLOSED catalog visibility, PUBLISHED-only current booking selection and distinct PREPARING/UNAVAILABLE display with API/view-model labels and regression tests. New exact HEAD CI pending.

- 6684a6d CI 46641915152 failed on TZ-05 missing new sold/blocked fields; fixture corrected. Q-031 public catalog GET guards use shared trusted IP HMAC counters (technical defaults 120/min general, 300/min seats, configurable, load validation pending), malformed IDs count, 429 Retry-After and fail-closed 503. Q-037 real DB regressions for canceled/expired order read-only access and existing credential expiry. Exact HEAD CI pending; frontend polling/backoff still Track A/E. No shared DB changes.

- 310b4d5 CI 46654481850 failed on three obsolete CAT-08 assertions and two rate-limit HTTP tests (dynamic import after vi.resetModules gave distinct AppError class identity). Fixed test expectations and shared static imports. F06/F07 added explicit gated GET /internal/jobs/deliver-outbox (one approved synthetic order, V2 separated target, prior acknowledged marker preflight, approved 8-attempt policy) and /internal/jobs/check-consistency (opt-in local/test/integration preview), CRON_SECRET first, no schedules, no live enablement. Global operational delivery, actual V2 sheet validation and history migration, external alerts/recipient approvals remain open. Exact HEAD CI pending; no shared DB or production writes.

- 2ba75fe CI 46655420481 verified success. F07 adds append-only operational_alerts intents (UNKNOWN 10min/imminent and review severity, dedupe by episode/case), internal_job_runs per invocation with one terminal update, guarded monitoring route and outage dedupe by last successful run or explicit activation time. Threshold proposals 3min for minutely jobs, 65min hourly; critical expiry/recovery, warning Sheets/consistency. No external send or cron schedule activation. Monitoring opt-in only local/test/integration preview; critical jobs continue if monitoring journal write fails. Migration and regression tests authored, exact HEAD CI pending. Preview DB unchanged. Independent scheduler/recipient/channel/retention and production activation remain open.

- cd14773 CI 46656544968 DB succeeded, check failed on generic SqlExecutor test typing; fixed. F05 local/test self-enrollment/rotation HTTP begin/finish, server-generated secret, encrypted session-bound 5-min challenge, CSRF, shared login limiter, password/OTP and fresh session checks, atomic revocation/audit, DB tests. No recovery bypass, separate MFA threshold or staging/production activation. F04 completed refund read replay no longer requires PG availability or changes ledger; ordinary seat settlement still gated by trusted cancellation adapter and paper-ticket evidence. Exact HEAD CI pending; no shared DB writes.
