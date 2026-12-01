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
