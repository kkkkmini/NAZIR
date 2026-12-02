# NAZIR — Track D: External Integrations & Infrastructure

> 2026-11-30 KST | initial audit | OPEN / no production activation
> Scope: external dependencies and read-only infrastructure inspection. No code, shared configuration, production credentials, real payment or contract changes. Dedicated branch `gpt/nazir-track-d-external`, based on `claude/nazir-integration`. This is a status ledger, not a policy decision. Repository is public: no credential values, account identifiers, customer data or private vendor correspondence.

## 1. Launch gates and owners

| Gate | Status | Owner / next action |
|---|---|---|
| E-012 Toss signed webhook | BLOCKED | Owner asks Toss for written MID-specific signing-key contract; engineering validates sandbox signatures |
| Toss merchant/card approvals | UNKNOWN / launch gate | Owner checks merchant dashboard and application status, card companies and ticket/prepayment settlement conditions |
| Toss Sandbox SBX | OPEN | Test key pair in isolated Preview; engineer runs controlled tests |
| E-001 NICE contract + DI | BLOCKED | Owner requests contract, DI entitlement and current institution guide |
| Q-020 NICE egress IP | BLOCKED | Owner confirms shared static IP acceptable and test/prod registration; engineer compares architecture before purchase |
| E-007 infrastructure/Q-038 scheduler | OPEN / launch gate | Confirm commercial plan, one-minute scheduling, function duration, actual DB pool/region; policy approval separately |
| E-011 Sheets/Q-014 | PARTIAL | Step 9 owns pilot write/replay/ordering tests; Track C/owner approves columns, permissions, retention |
| Production isolation/backup | OPEN / launch gate | Separate DB, credentials, domain, monitoring, recovery drill |
| GitHub CI | AVAILABLE | Integration session verifies final merged SHA; avoid redundant pushes |

## 2. Toss Payments

Evidence: `docs/STEP6_HANDOFF.md` on `claude/nazir-step6-payments`, dated 2026-11-30: gck/gsk adapter, confirm/lookup/recovery implemented, no webhook route, production startup refuses Toss; tests are mock/stub/DB, no actual Sandbox in that session. A separate frontend session has reported a test-page/SDK attempt, not evidence of complete signed webhook verification. Current Vercel env metadata contains PAYMENT_PROVIDER, but no TOSS_* variables visible; no secret values inspected. Connected Gmail search did not establish merchant approval; other accounts or dashboards may have evidence.

Official references (checked 2026-11-30):
- https://docs.tosspayments.com/reference/using-api/api-keys — gck/gsk for payment-window type, gsk API version 2024-06-01, approve/cancel/paymentKey lookup; security key issued only for individual API integration.
- https://docs.tosspayments.com/reference/using-api/webhook-events — all documented events signed; raw payload + transmission time HMAC-SHA256 with security key; multiple signatures possible; 5-minute freshness recommendation. PAYMENT_STATUS_CHANGED has no eventId; transmission-id changes each send. Do not use transmission-id as event dedup key.
- https://docs.tosspayments.com/reference — orderId lookup not supported by gsk. Do not assume sk from different MID works for gck/gsk payments.
- https://docs.tosspayments.com/guides/v2/payment-widget/integration-window — current payment-window flow and server confirm.
- https://docs.tosspayments.com/guides/v2/get-started/payment-products — card screening up to 14 days.
- https://docs.tosspayments.com/guides/v2/get-started/environment — test environment approvals are simulated.

Written support questions: (1) Does this gck/gsk MID receive signed PAYMENT_STATUS_CHANGED? Which exact key for verification and issuance procedure, in test/live? Can same MID's individual-API security key be used, and how is association/rotation handled? (2) Stable dedup identity absent eventId; semantics of createdAt, paymentKey, status, lastTransactionKey and retries/reordering; cancellation notifications. (3) IN_PROGRESS/EXPIRED paymentKey lookup responses; callback loss before confirm, orderId lookup alternatives or entitlement; never blindly approve or release protected seats. (4) Card screening status, permitted card/easy-pay, fees, settlement for future performances, public test site requirement. If no supported signed contract, escalate to explicit architecture decision; no unsigned path or silent switch to legacy ck/sk.

Sandbox plan: isolated DB, dedicated test MID or official public test pair, protected preview with narrowly scoped webhook access only after review, no real payment. Exercise browser success/fail/close, callback loss before and after confirm, amount/order/MID/method mismatch, idempotency/retry, status query for approved/auth-only/expired, full/partial cancel and transaction keys, signature valid/invalid/missing/stale/rotation, duplicates/out-of-order, confirm response lost, verify no duplicate ticket/seat and safe recovery. Record sanitized evidence against exact SHA; no raw keys/card/PII. Test vs live key provenance distinct. PG fees per contract, unknown; Sandbox simulated.

## 3. NICE

Evidence: PROVIDERS.md section 2.6 on integration branch records no institution-specific contract/guide, adapter fail-closed, DI required for subject identity/seat quota; current Vercel env metadata shows IDENTITY_PROVIDER but no NICE_* variables visible. Connected Gmail did not establish contract or approval.

Official https://auth-guide.niceid.co.kr/ (public guide v1.0 opened, detailed refetch timed out; IP and technical specifics rely on existing repository original-source review): server token -> authentication URL -> callback -> encrypted server result; existing guide records outbound IP registration before key issuance, DI field, 24h token and 10m URL. https://www.niceid.co.kr/inquiry/steps independently confirms carrier approval 3–5 business days, no separate free authentication tests, billing start by agreement. Contract inquiry 02-3771-1588 / niceid@nice.co.kr.

Owner: confirm application/approval, contracting entity, quote (minimum/volume/overage/tax/start), DI explicitly enabled, institution-specific docs/test vectors, test/prod credentials and designated testers, callback URL and egress IP requirements, acceptance of Vercel shared static IP / fixed proxy and regions. Ask about query-state preservation, repeated/concurrent result retrieval, expiry and same-token requirements, key rotation and result formats. Do not send client secrets through chat/GitHub. Proposed repository names NICE_CLIENT_ID, NICE_CLIENT_SECRET, NICE_ALLOWED_CLIENT_IDS; final configuration follows contract. Engineering: official crypto vectors, callback replay/concurrency, data minimization and DI HMAC, failure path, quota identity test. Real authentication may be charged; require owner approval and isolated test policy. No production activation.

## 4. Google Sheets

Evidence: Step 9 handoff and `docs/STEP9_SHEETS_LIVE_PLAN.md` on `gpt/nazir-step9-outbox`. Dedicated TEST sheet connector synthetic write/read/delete and duplicate named-range probes recorded; connector may serialize requests. Vercel metadata shows GOOGLE_SHEETS_CLIENT_EMAIL, GOOGLE_SHEETS_PRIVATE_KEY, GOOGLE_SHEETS_SPREADSHEET_ID both generic Preview and Step 9 branch-specific Sensitive entries, plus branch-specific NAZIR_SHEETS_SMOKE_SECRET; no Production entries visible. Generic Preview scopes should be reviewed for least privilege after coordination; no change here. Metadata does not prove token validity or service-account sharing. Step 9 reported CI/Ready at 6942516; actual runtime read and controlled write E2E not independently run by Track D. No production sheet or approved final schema verified.

https://developers.google.com/workspace/sheets/api/limits: reads and writes separately 300/min/project and 60/min/user/project; service account counts as one user; atomic batch, 180s API timeout, 429 backoff, ordinary REST quota use no extra charge. Atomic batch alone does not give general CAS. Keep machine-owned raw grid separate from human operator view. Proposed view: order number, performance/session, seats, order/payment/refund state, approved/refunded amount, event/update time; technical row/version/markers per Step 9, no raw phone/name/DI/payment key/secret by default; E-011/Q-014 final approval pending. Separate preview/prod sheets and service accounts, editor only for machine, operator least privilege, no public link, retention/deletion and reconciliation. Step 9 owns synthetic order -> outbox -> Sheets replay/concurrency, capacity, marker rotation and scheduler; no duplicate implementation. PostgreSQL is sole source of truth, mirror errors must not undo orders.

## 5. Vercel

Actual project exists, Next.js, one verified vercel.app domain, no custom domain shown. Team endpoint omitted billing plan; actual Hobby/Pro status not verified. Env list shows only Preview targets, no Production variables; DB/auth vars scoped mainly to claude/nazir-integration; 7 pool/timeout vars, CRON_SECRET and provider-specific keys not visible. Presence/absence is metadata only and may change; no values read. Deployment/function region, actual max duration, static IP enablement and usage not verified. Step 6 return route maxDuration 90s, recovery 60s per handoff.

Official https://vercel.com/pricing and https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing: Hobby non-commercial, cron once/day with hour-level precision; Pro one minute, 100 jobs/project; function execution metered. Cron is now legacy with Schedules migration announced; no scheduler switch without coordination. https://vercel.com/docs/functions/configuring-functions/duration and https://vercel.com/changelog/higher-defaults-and-limits-for-vercel-functions-running-fluid-compute: validate actual Fluid Compute mode and route duration in target deployment, not historical max values. https://vercel.com/docs/networking/static-ips: Pro/Enterprise shared egress, $100/project/month plus private transfer, project-level not per environment. No default fixed outbound range. NICE acceptance required before spending; dedicated alternative if required, fixed-IP relay only if approved/security-reviewed; no open proxy.

Recommendation (not approval): Pro ~$20/month for one paid seat plus usage, confirm team billing and commercial eligibility. Use existing Preview for read-only diagnostics, then separate Production credentials/DB, custom domain/DNS TLS and callback URLs, restrict preview/protect operator endpoints, exact trusted origin and IP header verification, CRON_SECRET, no PII in logs. Q-038 target 1-min expiry/recovery and bounded outbox schedules; UTC, no exact execution guarantee, overlap-safe lease and heartbeat/alert. Production cron cannot be assumed to run on preview. Configure duration for confirm/recovery with bounded timeouts; test timeout recovery. Monitor failure rates, UNKNOWN age, queue/dead events, database connections and spend; keep alerts free of PII. No plan/domain/settings changed.

## 6. Neon

Actual connected organization plan Free; one visible NAZIR Preview project, PostgreSQL 16, AWS Singapore (ap-southeast-1), history retention 21600s (6h), default compute settings 0.25–2 CU, suspend timeout reported 0 (actual behavior not tested). One default branch named production inside Preview project, not evidence of actual production data; branch unprotected. Separate Production project recommended, no mutation or SQL executed.
Official https://neon.com/pricing: Free 100 CU-hr/project/month, 1 GB/project; Launch usage-based $0.106/CU-hr, $0.35/GB-month storage, $15/month typical intermittent example, history storage additional. Minute scheduler may keep compute awake: measure cost; not fixed $15. https://neon.com/docs/connect/connection-pooling: up to 10k pooled clients, real transaction capacity is much smaller and compute-dependent; transaction pooling. Runtime pooled URL, direct migration URL only in restricted context; set 7 NAZIR_DB_* pool/timeouts from CURRENT_STATE after load test, observe query/lock wait, test real Neon concurrency. Evaluate region matching (current Singapore, not Seoul), cold start and burst. Production separate credentials/project, protected access, agreed recovery objectives, PITR window and tested restore, backup privacy/retention. No live data copied. Free reasonable for isolated development, Launch recommended subject to approval/usage.

## 7. GitHub Actions

Public repo, .github/workflows/ci.yml on integration branch: push all branches + pull_request, Node 22 check (lint/typecheck/Vitest/build/bundle) and separate PG16 contract test job, 15-minute timeout each. Public repo standard hosted runners generally free (https://docs.github.com/en/billing/managing-billing-for-your-products/managing-billing-for-github-actions/about-billing-for-github-actions); account-specific billing/usage unverified. Preserve CI and milestone pushes, final integration exact SHA checks. This docs-only branch commit may trigger existing CI and automatic Preview; no workflow or deployment settings altered.

## 8. Cost scenarios (USD/month, before tax/FX/usage; not a quote)

- Vercel Pro 1 seat ~$20 + Neon Launch typical ~$15 = illustrative ~$35, excludes NICE, PG, domain, egress, extra usage; not a final operating budget.
- If shared Static IP add-on required and accepted, add $100/project/month plus transfer: illustrative ~$135 for one enabled project; extra project may incur extra charges. Compare alternative only after NICE answer.
- Sheets REST ordinary quota usage $0; actual Google Workspace/Cloud arrangements unverified. PG/NICE fees unknown, need contract quotes.

## 9. Immediate owner actions

1. Toss dashboard: product/MID type, application/card screening status, test key availability (only yes/no, not values); submit written E-012 and dedup questions via developer support; no real payment.
2. NICE: contract/DI/IP and pricing questions now, no paid order until approved; if contracted, provide non-sensitive status and institution guide via approved secure channel.
3. Vercel Billing plan and intended domain; do not buy Static IP yet. Track D then prepares approved sandbox scope and handoff to integration/Track C.
4. Sheets final operator requirements and test account scope with Step 9. No production mirror enabled.

## 10. Evidence limitations / changes

Read-only GitHub docs (PROVIDERS, DECISIONS, ARCHITECTURE, STEP6_HANDOFF, STEP9_OUTBOX_HANDOFF, STEP9_SHEETS_LIVE_PLAN, CURRENT_STATE, CI), Vercel project/domain/env metadata, Neon organization/project/branches, connected Gmail search. CURRENT_STATE dated 11/28 is stale for independent Step 6–9 status; prefer branch-specific handoff; no merged status claim. Official public docs rechecked above, NICE detailed public guide refetch timed out. No Toss/NICE dashboard access or support response, no actual provider calls, no service account credential validation, no plan/billing change, no production tests, no shared branch/config writes. No secrets in this document. Review and merge docs only via integration owner.

---

## 11. 2026-12-01 Step 6 final handoff — current backlog (supersedes earlier Toss status)

Evidence: https://github.com/kkkkmini/NAZIR/blob/cdcda36357c1ba6b673269f6b576aa603fd73e46/docs/STEP6_HANDOFF.md §§2–7,9,13. Preservation branch is evidence only; Track F owns integration code, Track E owns independent QA. No merge from Track D. Handoff records 967 unit/916 DB tests and local build success; not independently rerun here. The two implementations have different route/env contracts; no env changes until Track F publishes final names. This section supersedes earlier statements of no sandbox test and old initial payment scope. Business registration and actual merchant contract pending; historical application must not be advanced under a non-operating entity. Private application details omitted because repo is public. Owner confirms closure/expiry with Toss before new application.

### Status and priority

| ID | Priority | State | Next / owner |
|---|---|---|---|
| D-T01 | P0 | PARTIAL | Owner has developer account and trial keys; actual merchant registration/contract/merchant admin access pending. Confirm disposition of unfinished application and new merchant onboarding with Toss 1544-7772; no assumption of automatic closure. |
| D-T02 | P0 | PARTIAL | Public documentation-key Sandbox passed card approve, IN_PROGRESS, post-approval replay/concurrent duplicate, EXPIRED_PAYMENT then ABORTED, PC nonce, PC/emulated-mobile cancel. Actual phone/app success/fail, pre-approval concurrency, near-expiry replay, trial-key path remain. Track D prepares, Track E verifies final integrated SHA. |
| D-T03 | P0 | OPEN | Trial store distinct from doc sample and contracted MID. Obtain correct gck/gsk pair via developer center, securely configure only approved isolated test branch after F confirms names and schema; derive expected MID from actual test response/official dashboard, not guessed. |
| D-T04 | P0 | OPEN | Trial store card, Toss Pay, Naver Pay actual device tests. Contracted KakaoPay test key required; code support only until approved. No mobile micropayment or virtual account. |
| D-T05 | P0 | OPEN | Trial-store transactions API: create synthetic approval + full/partial cancel, query recent 3 days, validate nonempty records, MID scope, amount sign/status, per-transaction key, KST boundary, cursor, late arrivals/duplicates. 200 empty on public docs key is not real data evidence. |
| D-T06 | P0 | BLOCKED | E-012: signed webhook key applicability and explicit no-webhook contract approval unresolved. Do not enable unsigned webhook or loosen production startup; send questions to Toss. Track F owns selected recovery/reconciliation integration and startup policy; Track E validates. |
| D-I01 | P0 | PARTIAL | Preservation Preview READY at cdcda36 (matching deployment metadata), project Vercel Authentication enabled all_except_custom_domains. No deployment-time env snapshot or anonymous access test available; current DB vars are integration-branch-scoped, global Sheets credentials and runtime/provider flags visible by metadata. Do not run payment or DB test here. |
| D-I02 | P0 | PROPOSED | Before any new preview: branch allowlist via dashboard Ignored Build Step or git.deploymentEnabled in shared config with F approval; review existing branch-specific deploys, avoid blocking approved Step 9 test. Existing deployment not affected by future skip; owner approval for deletion/restriction and redeploy. Restrict Sheets creds to approved branch(s); remove global copies only after checking Step 9 consumers; no env/deploy/DB changes yet. |
| D-I03 | P0 | OPEN | 1-minute Recovery/expiry jobs, proposed transaction reconciliation every 15 minutes with daily complete overlapping audit and catch-up (not policy). Vercel Pro or alternative authenticated scheduler; test protected Preview via separate approved narrow access, do not disable whole-project protection. No assumption native production Cron runs in Preview. Lease/fencing, no overlap corruption, heartbeat and alert delivery. |
| D-T07 | P1 | BLOCKED CONTRACT | Actual merchant MID/test keys; card and easy-pay UI/variant keys per contracted product, card-company and easy-pay activation; approved merchant site and review. |
| D-T08 | P1 | BLOCKED CONTRACT | Live secrets segregated; actual small payment/cancel only after separate approval and all sale gates. |
| D-N01 / D-S01 / D-I04 | Parallel | OPEN | NICE contract/DI/IP, Step 9 Sheets runtime E2E, Neon production isolation/backup, plan/cost remain as §§3–7. |

### Official recheck 2026-12-01

- https://docs.tosspayments.com/guides/v2/get-started/environment: trial and MID test keys support Toss Pay/Naver Pay; KakaoPay requires contracted MID test keys. Trial transactions query limited to recent three days. Test approvals simulate payment, no actual debit.
- https://docs.tosspayments.com/reference/using-api/api-keys: security key only issued for individual API integration. https://docs.tosspayments.com/reference/using-api/webhook-events: documented events have signature header, transmission-id changes per send. Contradiction remains for gck/gsk verification until merchant-specific answer. https://docs.tosspayments.com/guides/v2/payment-widget/integration-window documents redirect and server confirm for synchronous checkout; not blanket authorization for webhook-free operation.
- https://docs.tosspayments.com/reference (transactions): GET /v1/transactions, transactionAt range, transactionKey cursor, limit default 100 max 5000, 60s timeout recommendation, separate transactionKey for each approval/cancel. Empty docs-key result not proof; reconciliation cannot substitute for missing pre-approval paymentKey or prove failure from absence.
- https://docs.tosspayments.com/guides/v2/get-started/payment-products: application -> document/homepage review 1–2 days -> card review up to 14 days, test checkout sufficient for homepage review; legitimate sale product, guest purchasing and business footer info. Unfinished application cancellation/expiry behavior not established in public sources; ask support, do not submit again on wrong entity.
- https://vercel.com/docs/environment-variables, https://vercel.com/docs/project-configuration/git-configuration, https://vercel.com/kb/guide/how-do-i-use-the-ignored-build-step-field-on-vercel: generic Preview envs apply across non-prod branches; branch-scoped envs narrower; future auto builds can be restricted by branch. Recommend dashboard allowlist to avoid shared code edit, verify current settings and coordination first.

### E-012 acceptance and F/E handoff

Ask Toss in one technical support request: (1) exact signed PAYMENT_STATUS_CHANGED key for gck/gsk test/live MID, event scope, key rotation and stable duplicate identifier; (2) whether synchronous card/Toss Pay/Naver Pay/KakaoPay may operate without receiving webhooks, including external cancellation and lost redirect/confirm; (3) recovery contract for approved vs auth-only, missing paymentKey, transactions completeness/latency and date boundary; (4) merchant-specific contract constraints. Public docs prove confirm flow but not explicit approval for entire no-webhook operating architecture. If permitted, still require F/C approval of exception to existing policy, actual scheduler heartbeat/alert and independent E verification. Recovery by known paymentKey + transactions report are complementary: report-only findings must not auto-issue tickets or release protected seats. No webhook payload without verified signature may change state. Recovery and reconciliation declarations alone do not prove schedules run. Include 30-min UNKNOWN CRITICAL per handoff; suggested monitoring: failure/missed heartbeat and reconciliation drift, no PII in alerts. F owns migration/route/startup wiring and env finalization; E owns physical mobile, external cancel, missing redirect, lost response, duplicate, overlap, downtime catch-up and no double sale checks.

No provider support request sent, no settings mutated, no trial payments executed in this update. Prior cost and NICE/Sheets/Neon work remains open. All proposals subject to approvals; this is not launch authorization.

## 13. Track D Phase 2 execution — 2026-12-02 KST

| Work | Outcome and evidence |
| --- | --- |
| Preview deployment policy | Vercel had **Only build pre-production** selected, with `if [ "$VERCEL_ENV" == "preview" ]; then exit 1; else exit 0; fi`. The linked Git repository had no deploy hooks. The previous selection and command are the rollback reference. Track B and C's latest observed independent previews came from documentation commits. The two Track F branches were already contained in integration: `track-f/order-limit-10` at `30cb340` and `track-f/step6-selective` at `e443198`. The latest Track F handoff identifies integration as the current Preview baseline. The approval reviewer rejected the first proposed rule that retained both F branches and rejected the narrower two-branch rule over possible Production build impact. Both writes were blocked. The existing rule is still in effect and no allowed/blocked Git deployment test was run. |
| Preview protection | Vercel Authentication was enabled in the live project response with deployment type `all_except_custom_domains`. Protection settings were left in place. The prior phase verified an unauthenticated redirect; this pass did not obtain authenticated access to POST the application smoke route. |
| Isolated Neon DB | Created the fresh `nazir-step9-test` project in the existing Free organization, Singapore AWS, PostgreSQL 16, with default branch `step9-test` and DB `nazir_step9_test`. Verified the named DB directly using a metadata query which returned PostgreSQL 16.16 and zero public tables. No shared DB was copied or queried. Free pricing at verification was $0 with up to 100 projects and 100 CU-hours and 1 GB storage per project. No plan change. Migrations, fixtures, sequence initialization and Vercel runtime binding are pending. See [Neon pricing](https://neon.com/pricing). |
| Sheets credentials | All three `GOOGLE_SHEETS_*` entries are Sensitive and each has both a general Preview entry and a dedicated Step 9 entry. A Step 9-only `NAZIR_SHEETS_SMOKE_SECRET` exists. Integration has branch-scoped DB variables but no dedicated Sheets credential set or enable flag in the inspected inventory. Step 9 does not have a branch-scoped DB URL or write gates in that inventory. Existing Sensitive values are unavailable for recovery through the connected API. A supported source and a verified replacement are needed before retiring the general entries. No values were read and no variables were added, moved or removed. |
| Server token and header read | Exact route is `POST /api/v1/internal/jobs/sheets-preview-smoke`. Requires protected Vercel access and an application bearer. The integration source additionally requires the explicit integration flag and approved TEST spreadsheet ID match. The header range is `Orders!A1:L1`. No authenticated POST or Google server response was obtained. |
| Synthetic write and fault checks | Exact route is `POST /api/v1/internal/jobs/sheets-preview-order`. It requires the Preview branch gate, `NAZIR_RUNTIME_ENV=test`, explicit write enable, a distinct bearer, one configured synthetic order UUID, exact approved pooled DB host and DB name, approved spreadsheet and tab, row capacity and first sequence from the isolated DB. The endpoint can process at most one due event for that order. The fresh DB has no app schema and its first sequence has not been established. No synthetic DB orders or Sheets writes were attempted. Local focused tests at local Step 9 `b545d3b` passed 31/31 across six files, covering the helper and worker code with test doubles. Live failure, retry, lost response and duplicate suppression remain unverified. |

### Revision and continuation

- The live integration comparison resolved to `5cc263a3fb938bdc9d295638327e27987832a740`. Its Vercel check succeeded and the Preview was READY. The GitHub workflow lookup returned no Actions runs for that SHA, so check/db success on `e443198` is historical evidence only. [Integration commit](https://github.com/kkkkmini/NAZIR/commit/5cc263a3fb938bdc9d295638327e27987832a740)
- The Step 9 remote branch and READY Preview matched `6942516e472e9d282da2320311ccc98ef0ccf3ab`. The GitHub CI workflow reported success for this SHA. Local test results above use a different commit. [Step 9 CI](https://github.com/kkkkmini/NAZIR/actions/runs/46413984595)
- Resume with a vendor-supported Preview-only allowlist that demonstrably preserves Production handling, or resolve the rejected setting change with the project owner. Use the approved secret entry path for the isolated DB and test credentials, and obtain authenticated access to the one protected test deployment. Apply the selected revision’s migrations on the isolated DB, verify the sequence against an unused TEST grid slot and confirm header read before enabling a single synthetic-order write. Capture event state, row, and marker evidence for the success and controlled retry/replay cases, then disable pilot write access. No Production configuration, shared DB data, payment, contract or application code was changed.

## 14. Track D Phase 3 — 2026-12-02 KST

### Sheets / Neon 격리 Preview · 부분 완료

- Track F 최종 인수인계와 원격 비교로 revision을 정했다. 통합 정본은 `a048949b5734855106fa60df80d229504a9cea28`, 격리 파일럿 대상은 `gpt/nazir-step9-outbox`의 `6942516e472e9d282da2320311ccc98ef0ccf3ab`이다. 후자는 통합의 조상이며 현재 Step 9 READY Preview와 정확히 일치한다. 해당 SHA의 체크아웃만 마이그레이션과 합성 fixture에 사용한다. [Track F 인수인계](https://github.com/kkkkmini/NAZIR/blob/a048949b5734855106fa60df80d229504a9cea28/docs/project/tracks/F_FINAL_HANDOFF_20261202.md) · [Step 9 CI](https://github.com/kkkkmini/NAZIR/actions/runs/46413984595)
- 환경변수 목록을 값 복호화 없이 대조했다. Step 9에 Sensitive `GOOGLE_SHEETS_CLIENT_EMAIL`, `GOOGLE_SHEETS_PRIVATE_KEY`, `GOOGLE_SHEETS_SPREADSHEET_ID`, `NAZIR_SHEETS_SMOKE_SECRET`이 등록돼 있다. Sheets 3개는 동일 이름의 전체 Preview 항목도 존재한다. 기존 3개는 Step 9 서버 내부 재사용 후보이며, 배포 시점에 적용된 값·TEST 대상·Google 권한은 아직 검증하지 못했다. 기존 smoke 값은 Vercel에서 회수하지 않는다. Step 9 전용 DB URL과 write gate는 메타데이터에서 확인되지 않았다.
- 연결된 Vercel 인증으로 정확한 Step 9 배포의 smoke 경로에 GET을 보내 앱 `405 Method Not Allowed`와 일치하는 `x-matched-path`를 받았다. 해당 도구는 GET만 지원한다. 앱 bearer로 인증된 POST를 수행할 기존 비밀 저장소나 서버 측 실행 경로는 확보하지 못했다. `405`는 경로 도달 근거다. Google 토큰/헤더 조회의 증거는 아직 없다. [Step 9 smoke 구현](https://github.com/kkkkmini/NAZIR/blob/6942516e472e9d282da2320311ccc98ef0ccf3ab/src/server/outbox/sheets-preview.ts)
- Neon의 `nazir-step9-test` 프로젝트에서 `nazir_step9_test`에 읽기 전용 조회를 실행했다. PostgreSQL 16.16, public 테이블 0개, 시퀀스 0개. 공유 DB 접근 없음. URL을 관리 UI에서 입력하고 마이그레이션 실행기에 안전하게 공급하는 경로가 확보될 때까지 스키마·fixture·Vercel 바인딩을 보류한다. Prisma 이력 없이 SQL만 실행하면 재실행에 영향을 주므로 해당 SHA의 `prisma migrate deploy`를 사용한다. 광범위한 seed 적용도 보류한다.

#### 사용자 UI 단계와 후속 실행 순서

1. Vercel의 **nazir → Settings → Environment Variables**에서 **Preview → gpt/nazir-step9-outbox** 범위를 확인한다. Google Cloud에서 전용 서비스 계정에 Sheets API를 사용하도록 설정한 프로젝트인지, Google Sheets에서 그 계정이 전용 TEST 문서에만 편집 권한을 받았는지 확인한다. 기존 3개는 우선 유지한다. 앱 smoke bearer 원본이 본인 비밀 저장소에 있으면 Vercel 값을 유지한다. 원본을 잃었다면 로컬 비밀 관리자에서 32자 이상 무작위 값을 생성하여 Step 9 전용 `NAZIR_SHEETS_SMOKE_SECRET`을 교체하고 같은 저장소에 보관한다. 서비스 계정 값은 smoke 오류가 실제로 발생했을 때만 원본을 점검·교체한다. 전체 Preview 항목 제거는 대체 성공 및 활성 소비자 확인 이후 별도 처리한다.
2. Neon 콘솔의 **nazir-step9-test → Connect**에서 **step9-test / nazir_step9_test**를 선택한다. Vercel 동일 브랜치 범위에 pooled URL을 Sensitive `DATABASE_URL`, direct URL을 Sensitive `DATABASE_URL_UNPOOLED`로 직접 입력하고 `NAZIR_RUNTIME_ENV=test`를 지정한다. direct URL은 승인된 비밀 주입을 통해 마이그레이션 실행기에만 전달한다. 채팅, Git, 명령 인자, 로그에 자격증명을 넣지 않는다. 기존 값과 겹치는 항목은 편집 전에 브랜치 범위를 확인한다. 환경변수 반영을 위해 정확한 SHA의 Step 9 Preview를 재배포한다. write gate는 꺼둔다.
3. 보호된 배포에 접근할 권한이 있는 Vercel 계정과 앱 bearer를 둘 다 사용할 수 있는 실행 환경에서 `POST /api/v1/internal/jobs/sheets-preview-smoke`를 호출한다. Secret은 요청 헤더로만 주입하며 응답은 HTTP 상태 및 `token/read` 또는 실패 단계만 기록한다. `200`과 `token/read: ok`가 읽기 합격이다. `502`는 configuration/token/read 단계에 따라 진단한다. 별도로 TEST 문서 ID, `Orders` 탭과 12열 헤더 템플릿 일치를 확인한다.
4. direct 접속에서 DB 이름·endpoint를 확인한 뒤 정확한 SHA에서 `npm run db:migrate:deploy`를 실행하고 Prisma 적용 이력을 점검한다. 전용 TEST 탭의 numeric ID, 행 수, 빈 첫 슬롯과 기존 marker를 확인한다. 격리 DB에서 실제로 발급되는 첫 주문 시퀀스를 관찰하고 최소 합성 fixture 및 주문 하나만 준비한다. 정확한 pooled 호스트·DB 이름, 승인 TEST ID(`NAZIR_SHEETS_PILOT_APPROVED_SPREADSHEET_ID`), `TAB_ID`, `ROW_CAPACITY`, `FIRST_SEQUENCE`, `ORDER_ID`를 `NAZIR_SHEETS_PILOT_` 범위에 등록한다. 별도 write bearer를 `NAZIR_SHEETS_PILOT_WRITE_SECRET`에 설정한다.
5. 위 조건이 모두 맞을 때 한시적으로 `NAZIR_SHEETS_PILOT_WRITE_ENABLED=true`를 설정해 배포하고 `POST /api/v1/internal/jobs/sheets-preview-order`로 주문당 한 번에 한 이벤트만 처리한다. 합성 주문 ID, outbox 상태·attempt, 슬롯과 marker 개수로 증빙한다. 실패 후 재시도, 응답 유실 후 readback, 동일 이벤트 재생, 중복 요청의 기대값은 동일한 슬롯·이벤트 marker 각 1개와 티켓/주문 추가 발급 0개이다. 재생이나 오류 주입에 필요한 제어 경로는 해당 SHA에서 먼저 확인하고 가능하지 않은 경우 테스트 대역 결과로 별도 기록한다. 완료 또는 중단 시 gate를 끄고 재배포한 후 꺼진 경로를 확인한다. 이전 enabled 배포에도 배포 당시 변수가 남을 수 있으므로 접근 권한과 폐기 방법을 **활성화 전에** 확정한다. 이번에는 쓰기 활성화 및 데이터 변경이 없었다.

### Toss 체험 상점 · 실행 준비 / E-012 계약 대기

- 계약 전 개발자센터 **개발 연동 체험 상점 → API 키**에서 결제창형 테스트 `gck/gsk` 쌍과 MID를 확인한다. F가 지정하는 결제용 격리 Preview에만 `PAYMENT_PROVIDER=toss`, `TOSS_CLIENT_KEY`, `TOSS_SECRET_KEY`, `TOSS_EXPECTED_MIDS`를 적용하고, 변형을 지정해야 할 때만 `TOSS_VARIANT_KEY`를 사용한다. 서버용 키는 비밀 UI로만 입력한다. 카드·토스페이·네이버페이는 테스트 승인 대상이고 카카오페이는 계약 MID 테스트 키 대상이다. 활성화·체험 상점 결제 실행은 이번에 하지 않았다. [Toss 테스트 환경](https://docs.tosspayments.com/guides/v2/get-started/environment) · [Toss API 키](https://docs.tosspayments.com/reference/using-api/api-keys)
- 실기기 iOS Safari와 Android Chrome에서 각 수단의 결제창 노출, 앱 전환·복귀, 승인과 취소/실패를 기록한다. 결제 인증 후 이탈, 승인 응답 유실, 중복 요청도 확인하고 주문·MID·금액·최종 PG 상태와 티켓 1회 발급을 대조한다. 증거에는 기기/OS/브라우저, 수단, KST 시각, 상태만 공개한다. 승인·부분취소·잔여 전액취소 후 `GET /v1/transactions`에서 최근 3일 거래의 KST 경계, MID, 결제/취소 금액과 상태, 각각의 `transactionKey`, 페이지 넘김, 겹친 조회와 지연 도착을 비교한다. 정산 기록은 공식 문서상 라이브 범위이다. [Toss API 레퍼런스](https://docs.tosspayments.com/reference)
- E-012는 차단 상태다. 공식 문서는 결제 성공 리다이렉트와 서버 승인을 설명하며, 웹훅 문서는 서명 검증 중 보안 키 사용을 명시한다. 보안 키 문서는 API 개별 연동 키에만 발급된다고 명시한다. 대상 결제창형 MID에서 사용할 서명 키와 전체 운영에서 웹훅을 생략할 수 있다는 계약 근거는 확인되지 않았다. 현재 Production 시작 조건을 유지한다. [결제 흐름](https://docs.tosspayments.com/guides/v2/get-started/payment-flow) · [웹훅 이벤트](https://docs.tosspayments.com/reference/using-api/webhook-events)

**Toss 문의 초안 · 미발송**

> 공연 티켓 예매에 결제창형 결제위젯을 연동 중입니다. 카드·토스페이·네이버페이 및 계약 후 카카오페이에 대해, 결제창형 테스트/라이브 MID에서 `PAYMENT_STATUS_CHANGED` 서명을 검증할 보안 키의 발급 경로, 적용 이벤트, 키 회전 중첩과 재전송 시 안정적인 중복 식별 기준을 서면으로 확인 부탁드립니다. 동일 MID 서명을 검증할 키가 제공되지 않는 경우, 웹훅을 수신하지 않고 서버 승인과 결제 조회·거래대사로 운영할 수 있는 수단과 계약 조건을 명시해 주세요. 앱 복귀 누락, 승인 응답 유실, paymentKey 미확보, 상점관리자 외부 취소·부분취소에 각각 어떤 조회 키와 최종 상태를 사용할 수 있는지, 거래대사의 완전성·지연·시간대 경계 및 누락 확인 절차도 부탁드립니다.

### NICE · 계약 전 문의 준비

공식 안내상 휴대폰 본인확인 응답에 DI가 포함된다. 계약 상품의 DI 권한, 실제 고정 IP 의무와 비용은 도입 문의에서 확인한다. 테스트/운영 키·등록 도메인·승인 절차도 서면 답변 대기다. [NICE 휴대폰 본인확인](https://www.niceid.co.kr/product/mobile) · [NICE 공식 도입 문의](https://b2b.niceid.co.kr/inquiry)

**NICE 문의 초안 · 미발송**

> 공연 티켓 예매 사이트에 PASS/SMS 휴대폰 본인확인을 검토 중입니다. 사이트 내 동일인 확인에 DI를 사용할 수 있는 상품과 심사 요건, 테스트/운영 환경 및 사이트 코드·도메인/계약주체 변경 시 DI 동일성, DI 이외 응답 필드 최소화 가능 여부를 안내 부탁드립니다. 서버리스 호스팅을 사용하고 있어 테스트/운영별 고정 공인 발신 IP가 필요한 API 단계, 여러 IP와 전환 중 중첩 등록 허용 여부, 콜백 출발지·등록 도메인 조건과 IP 변경 소요시간을 확인하고 싶습니다. 최신 서버 연동 가이드, 테스트 계정 지급 시점, 서류·심사 일정, 초기/월 기본료·건당 단가·최소 약정·부가세·초과요금과 실패·재시도 과금 여부를 포함해 견적 부탁드립니다.

### 스케줄러 / 모니터링 / 운영 DB

- 설계안은 결제 복구·주문 만료 1분, 대사 15분 및 일일 겹침 조회, outbox·정합성·헬스 검사 분리다. F의 내부 GET 라우트와 `CRON_SECRET` 계약을 사용하고, 스케줄러마다 환경·대상 URL을 고정한다. 결제 복구와 대사는 PG 승인 확인·대사 발견을 구분하고, 기존 DB 임대·fencing·중복키를 사용한다. 마지막 **성공** 시각, 처리량, backlog 최고 경과시간, 실패/재시도, 대사 차이, UNKNOWN 지속 시간과 alert 전달을 계측한다. 제안 임계치는 1분 작업의 3회 연속 성공 누락, 대사 30분 누락, UNKNOWN 30분 CRITICAL이다. 장애 후 체크포인트부터 다시 처리하고 PG 조회 속도 제한을 지킨다. 알림 내용에는 고객 정보와 비밀값을 제외한다. 수신자·당직 응답·복구 확인은 운영 승인 필요.
- Vercel Cron은 Production 대상이고 Hobby 최소 간격은 하루 1회다. 1분 검증은 인증된 수동 호출과 격리 환경의 임시 실행기로 먼저 검증한다. 제공사/플랜은 아직 선정하지 않았다. 무료로 가능한 중복 임대, 중단/재시작, 누락 heartbeat, 지연 복구 및 테스트 수신자 알림을 따로 확인한다. 이번에 통합 `a048949`에서 cron 인증·알림 전송 단위 테스트 **15/15 통과**. 실 스케줄, 알림 전달, 호스팅 장애 시 감시는 대기다. [Vercel Cron](https://vercel.com/docs/schedules/cron-jobs) · [Cron 요금과 제한](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing)
- 운영 계획은 별도 Neon 프로젝트와 역할 분리(runtime pooled / migration direct / backup direct), 운영과 격리 Preview의 권한 분리, 마이그레이션 전 복원 지점, 암호화된 별도 저장소에 보관하는 논리 백업이다. 테스트 프로젝트에서 확인한 history retention은 6시간이다. Free의 복원 가능 범위는 6시간과 변경량 1GB로 제한된다. 운영 후보 목표로 승인·티켓·재고의 RPO 15분 / RTO 60분을 제안한다. 목표를 충족하려면 PITR 의존 시간·별도 백업 간격·복구 인력과 대사 절차를 확인해야 한다. 일일 논리 백업만 남았을 때 15분 RPO는 보장할 수 없다. 무료 리허설은 합성 데이터의 custom-format dump를 별도 격리 대상에 복원하여 스키마 이력, 행·시퀀스, 주문/결제/티켓/outbox 정합성과 실제 소요시간을 확인한다. 현 환경에는 직접 접속 비밀 주입과 `pg_dump`가 확인되지 않아 리허설은 미실행이다. 장애 복구 시 판매를 일시 중단하고 복구 시점 이후 PG 승인·취소를 대사한 뒤 재개한다. [Neon 플랜](https://neon.com/docs/introduction/plans) · [Neon 백업 가이드](https://neon.com/docs/manage/backup-pg-dump)

### Track A / F 전달

- `5cc263a`의 CI [1차 실행](https://github.com/kkkkmini/NAZIR/actions/runs/46849777388/attempts/1)은 Track F 기록상 DB 및 lint/typecheck/unit 성공, `npm run build` 실패였다. 초기 보고의 Turbopack `next/font/google` Noto Serif KR 모듈 해석 오류와 F가 기록한 `fonts.gstatic.com` HTTP 500을 구분한다. 원시 1차 로그는 이번 환경에서 직접 열지 못했다. 같은 SHA의 [2차 실행](https://github.com/kkkkmini/NAZIR/actions/runs/46849777388/attempts/2) 최신 job 결과에서 build/bundle 및 DB 성공을 재확인했다. 일시적 폰트 다운로드 문제 가능성은 가설이며, 지속적인 앱 코드 결함의 근거는 확인되지 않았다.
- 현재 통합 `a048949`는 [CI 46864712560](https://github.com/kkkkmini/NAZIR/actions/runs/46864712560)에서 `check`, `db` 성공이며 해당 SHA의 Preview도 READY다. F 인수인계의 1,193 unit + 1,015 PostgreSQL 테스트 결과와 일치한다. A는 향후 자신의 최종 SHA를 별도 확인하고, F는 격리 파일럿 결과가 완료되면 통합 Preview의 Sheets 활성화·호환성을 따로 판단한다.

이번 변경은 Track D 독립 브랜치 문서에 한정한다. 자동 배포 제한은 후순위이며 Vercel 정책·환경변수, 공유 DB·Production, 결제·계약·요금제와 Track F 코드는 변경하지 않았다.
