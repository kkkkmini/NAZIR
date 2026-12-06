# Track F — integration completion backlog

## 2026-12-06 KST — Track F 단일 총괄 및 통합 후보 (현재)

A-1·A-2 독립 개발은 종료했다. 로컬 통합 후보와 BE-01~37 대조는 [F 통합 후보](tracks/F_INTEGRATED_PREVIEW.md)를 기준으로 본다. 보호 Preview 및 DB 기반 전체 검증은 진행 중이다. 아래 개별 검토 대기 기록은 인수 전 이력이다.

## 2026-12-06 KST — 통합 QA용 실행 게이트 (현재)

F 사전 준비 완료. A-1/A-2 개별 검토 결과를 기다린다. [CURRENT_STATE](CURRENT_STATE.md)의 실제 근거와 [HANDOFF](HANDOFF.md)의 착수 순서를 따른다. 이하 기존 F01–F10 기록은 구현/검증 이력; 해당 기록의 미완료 항목은 현재 코드·승인·실행 증거를 대조해 판단하며 자동으로 완료 처리하지 않는다.

| 게이트 | 완료 조건 / 아직 없는 증거 |
|---|---|
| A 승인 및 통합 | A-1/A-2 최종 SHA·CI, 공동 디자인/UX, F 후보에 통합, exact SHA 전체 lint/type/build/unit/PG 회귀; 사용자 승인 전 병합 금지 |
| 리허설 데이터 | B/A-1 최종 자료 및 승인된 200석×6회; 실제 운영 공개 여부/가격/예비석 별도 승인. 임시 데이터만 있는 현재 DB를 실운영 데이터로 오인하지 않음 |
| 고객 | mock 본인확인→회차→좌석→주문(10매/7분/활성 1건/15분 cutoff)→Toss test window→결제 확인서·티켓, 실패/이탈/재진입·좌석 동시성 |
| Toss | 실제 Sandbox 승인, MID/금액 검증, 모바일 TOSSPAY 복귀, 결제 조회·취소/환불/UNKNOWN 복구; 카드/토스페이 allowlist 응답만으로 성공 주장 금지 |
| 관리자 | 배포 MFA/권한·감사, 실제 주문/결제/좌석/예비석/환불·증빙 및 재처리, 고객 데이터 정합성 |
| Sheets | 실제 제한 runtime/승인한 isolated sheet·order, Outbox V1 private runner와 V2 Preview worker를 구분; V2는 별도 승인된 OrdersV2 대상 및 guard 검토, 키 로컬 보안 저장, write default off, retry/timeout/replay/idempotency·readback |
| 백업 | 통합 QA 주문/결제/티켓/outbox 포함 DB에서 logical backup→별도 격리 restore→16개 테이블 full fingerprint·sequence 및 스키마/권한 확인. 빈 DB 복구나 이전 CI를 실제 Neon 복구 성공으로 간주하지 않음 |
| 자동화 | 보호 Preview 제한 runtime role 및 인증 호출, 실제 만료/복구/일관성, 중첩·지연·재시작/감시기 자체 중단, 승인된 외부 알림 ack/retry 및 수신처 idempotency. QA 일회성 실행기 우선; 상시 스케줄 방식·비용·요금제/Production guard 별도 결정 |
| 성능 | DB Singapore와 Vercel region 정합; 페이지 500ms, 주요 내부 단계 1초, 클릭 즉시 반응 목표; cold/warm/외부 provider 분리 실측. A 개선 보존 |
| 출시 | 별도 Go/No-Go: 정식 Toss/NICE 계약, PG 보안/대사, 법률·환불 정책 승인(차등/할인 Phase2), 실제 공연 정보/공개·판매 시각, 운영 스케줄러 및 외부 수신처·복구, E 독립 QA. 12/12 홍보와 12/25 희망 예매는 운영 승인 아님 |

---

## 2026-12-02 KST — D → F technical ownership accepted (current; overrides historical assignments)

F is the sole technical owner of backend, Neon/Prisma and database permissions/backups/restore, Vercel/deployment/configuration/security, Google Sheets/Outbox, scheduling/monitoring/alerts, future Toss/NICE engineering and technical validation. D is business registration, foundation/seller entity, commercial contracts/screening and obtaining vendor requirements only; no technical delegation back to D. A-1 owns customer frontend plus B performance data; A-2 owns admin frontend; C remains independent pending owner discussion Dec 3; E independent final QA after F integration. No new policy decisions here. Plan A automatic PG remains primary, actual Toss/NICE activity deferred; Plan B bank transfer separate later, not started. Dec 6 target: one protected isolated test service using mock payment/identity, not public sales. Dec 12 publicity and Dec 25 sale remain conditional.

Read [D technical handoff](tracks/D_TO_F_HANDOFF_20261202.md), [frozen evidence ledger](tracks/D_EXTERNAL_INTEGRATIONS.md), [F acceptance and current execution plan](tracks/F_D_ACCEPTANCE_20261202.md). Exact prior code baseline a048949, CI 46864712560 check/db success (1193 unit + 1015 PostgreSQL per F evidence). This documentation change does not certify a new CI run or runtime. Historical D engineering assignments below are superseded. Preserve branches, pilots and snapshots; no production/shared DB changes, protection bypass, real payment, paid upgrades or credentials disclosure. Reconcile existing Work local changes before subsequent code integration.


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

- Step 6/F07: scoped per-payment Mock confirm/lookup fault queues and concurrent checkout test (legacy call-order queue retained only for existing test fixtures; no Mock browser checkout exposed); confirm response binding checked again in orchestration, regression prevents unrelated order mutation. Reconciliation refuses duplicate merchant refs as well as duplicate keys, counts only VERIFYING refunds as pending verification, adds trusted report scope/completeness/merchant/date gate and count-only report inspection. No actual PG report adapter, no persistence/checkpoint or real checkout. IN_PROGRESS re-confirm and expiry probe after protection remain gated by trusted authentication timestamp/merchant verification and exact evidence; NOT_FOUND stays non-resendable. No DB migration or external activation. Exact HEAD CI pending.

- F05 Q-005 targeted case payment requery implemented through same due-time/lease and recovery engine (non-production opt-in; no activation). Staff/Super authorization, CSRF, request audit and existing shared admin limiter; no manual override. Lease preflight before provider lookup and attempt-counter fencing on reschedule. DB regressions for active lease, isolated payment and staff review. Manual RELEASE_SEATS/evidence actions and post-protection confirm retry remain gated. No migration or shared DB write. Exact HEAD CI pending.

- c366420 exact CI 46658718313 verified SUCCESS (1183 unit + 1005 PostgreSQL). User delivered proposed Track C scope changes, NOT approved for implementation. See `tracks/F_PENDING_C_CHANGES_20261201.md` for preliminary impact map; continue existing policy integration, freeze accepted baseline first, then separately approved change. No code/schema/test or runtime changes in this intake.

- Track C final scope verified at 9514a64d and copied into integration (C_POLICY_CHANGE_20261201.md and C policy/legal drafts). D-006 max10/order/no cumulative cap approved for separate follow-up after baseline; full-price refund capability remains Phase 1 and fee calculation/settlement Phase 2. Internal tariff legally unvalidated, no publication/charging; Jan 29 earliest fee window, full refund fallback. Old integration test policy unchanged. Q-015 implemented separate shared OTP budgets (proposed configurable 5/account and 60/IP per 10min) and local/test MFA-verified SUPER_ADMIN one-field name/phone reveal with fixed reason codes and audit-before-response. No raw PII in audit, no production activation. New DB/HTTP regression tests; exact HEAD CI pending. Remaining MFA lost-device recovery requires identity-verified workflow; external/legal gates unchanged.

- Q-015 non-production administrator account containment: MFA-verified SUPER_ADMIN can deactivate another account or revoke all its sessions; shared limiter, fixed reason, transactional advisory serialization, target lock, audit rollback and idempotent replay; self-target forbidden. No credential resets or reactivation; identity-verified recovery/provisioning pending. Tests added, exact HEAD CI pending. Schedule clarification: Dec 12 internal goal/tentative publicity only, Dec 25 tentative booking open, not deployment approval. No changes to purchase/refund policy code, shared DB, or Production.

- E-005/E-010 Phase 1 ordinary seat refund intake API: immutable operator attestation of actual support receipt, verified buyer and all selected paper tickets not collected or recovered/invalidated, before performance start and after payment, DB ticket/ownership/full-price check. HTTP approval now requires intake; internal settlement kernel unchanged, excess unaffected. Corrections before PG via withdraw/recreate. Audit and PostgreSQL regression added. Proposed structured input/no PII, real manual register coordination and legal exceptions must still be verified; no real PG adapter, no ordinary seat settlement activation, no fee or quantity change. Exact HEAD CI pending.

- 2587d73 CI 46669693792: PostgreSQL 1008 passed, check failed on test timestamp types; typed query fixed. Ordinary seat refund settlement orchestration with explicit default-off gate, MFA session, fresh trusted PG lookup, exact immutable refund-type binding, intake revalidation inside existing global locks and BLOCKED inventory. PG execution recording checks intake. Actual provider port and onsite procedure still gated. Tx3 worker errors now counted separately for monitoring. No fee/quantity policy code changes, no shared DB writes. Exact CI pending.

- F06 shared marker generation and strict read-only synthetic-order history preflight verify full known applied prefix and cumulative row values; reject tampering, missing markers, beyond-known versions and unverified acknowledged rows. No global delivery or Google call made. Regression test authored, exact HEAD CI pending.

- ea5c5b2 check failed on ES target BigInt literal in test; corrected to BigInt(100000). Added MFA-authenticated masked monitoring read endpoint for bounded intent/job diagnostics, explicitly NOT_CONNECTED for external notifications; no delivery claim. Exact HEAD CI pending.

- Q-015 strict admin access mode removes password-only access from all deployed previews by default; isolated exact integration preview can only opt in to enrolled MFA with valid key, production always blocked even if mislabeled runtime. All route authorization goes through central strict session check. Unit/DB tests for mode, previous weak session and OTP replay. Initial provisioning and identity-verified recovery ceremony still gated. No env/account/production changes; CI pending.


## 2026-12-01 — separate ten-seat policy candidate

Verified old-policy code checkpoint and separate candidate, remaining gates: [F_VERIFIED_CHECKPOINT_20261201](./tracks/F_VERIFIED_CHECKPOINT_20261201.md). Candidate is not merged or deployed; exact CI must be checked.

- 2026-12-02: exact ten-seat candidate 30cb340 CI 46675724076 SUCCESS (1189+1010), fast-forwarded integration with CAS. Phase 1 internal immutable order refund version added (historical NULL preserved; not disclosure evidence or fee authorization). Isolated all-order verified-history mirror adapter adds per-order exact history validation and explicit supersession verification; no external global activation. CI pending for this batch.

- F07 test-only alert delivery queue with DB-clock leases, bounded retries, exact ACK and stable receiver idempotency key; no live channel or recipient configured. PG report audit stores immutable scoped aggregate counts and deduped critical mismatch intent (no provider keys/PII/state changes). SQL/Prisma and real PostgreSQL tests authored, exact CI pending. Report remains one-directional until provider contract and full ledger coverage verified.

- Recovery negative evidence is fenced under global order/payment/seat locks by current UNKNOWN lease; stale positive approvals still handled by established late-approval policy. Monitoring read exposes masked delivery/report metadata; worker failure/lease loss flagged. Strict mirror supersession failure creates DEAD review, not an acknowledgement. Tests added; exact CI pending.

- F05 isolated first-admin enrollment primitive: explicit localhost test DB allowlist, database name checked, table must be empty, serialized initial enrollment, password hash + encrypted MFA and consumed OTP + audit atomic. No HTTP/production/recovery bypass; live initial provisioning and lost-device verified identity procedure still require approved ceremony. CI pending.
