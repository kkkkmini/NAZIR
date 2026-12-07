# NAZIR — CURRENT STATE

## 2026-12-07 — manual transfer launch direction (supersedes prior release dates)

Track F leads the separate manual-transfer launch candidate; see [transition contract](tracks/F_MANUAL_TRANSFER_LAUNCH_20261207.md). Dec 12 development/design target, Dec 13 user and independent QA, Dec 14 full actual sales conditional on explicit Go. Dec 25 is retired. Existing NICE/Toss branches and DB remain preserved. No production activation.


## 2026-12-06 KST — Track F 단일 총괄 및 통합 후보 (현재)

A-1·A-2 독립 개발은 종료했다. 로컬 통합 후보와 BE-01~37 대조는 [F 통합 후보](tracks/F_INTEGRATED_PREVIEW.md)를 기준으로 본다. 보호 Preview 및 DB 기반 전체 검증은 진행 중이다. 아래 개별 검토 대기 기록은 인수 전 이력이다.

## 2026-12-06 KST — READY FOR INTEGRATION (현재 기준, 아래는 이력)

**F 독립 개발/사전 검증 종료; A-1·A-2 최종 개별 검토 완료 보고 대기.** 실제 고객/관리자 통합 체험·운영 출시 완료가 아니다. 세션 진입점은 [HANDOFF](HANDOFF.md), 브랜치 분류·복구 SHA는 [BRANCH_REGISTER](BRANCH_REGISTER.md), 상세 실행 기록은 [F 보호 리허설](tracks/F_PROTECTED_REHEARSAL.md), 남은 검증은 [INTEGRATION_BACKLOG](INTEGRATION_BACKLOG.md)의 최신 절이다. 오래된 절의 현재/최신 문구와 담당 지정은 당시 이력이다.

- 공식 integration `188cd74fbe1f49ff730d0774e2c65962605f34c8`; F 코드 검증 SHA `180f4b05b37bbe87d7426dee3c0840f999389d23`, CI [47499348607](https://github.com/kkkkmini/NAZIR/actions/runs/47499348607) check/db 성공 (보고 기준 1268 unit + 1017 PG = 2285). 문서 전용 이후 커밋은 새 CI 근거가 아니다.
- A-1 `claude/nazir-a1-customer-frontend` @ `1b4ce9d3`; A-2 실제 원격 `claude/nazir-admin-frontend-l6iztz` @ `5c88e9a` 조사 스냅샷. A-2가 조사 중 이동했다. 최종 승인 SHA/CI를 재조회한다. 두 브랜치는 이번 정리에서 수정하거나 병합하지 않는다.
- F: Neon PG16 Singapore 격리 테스트 DB 18 migrations / 35 tables, 실제 보호 Preview 카탈로그 read 확인, runtime과 owner 분리, backup 역할 35 tables read/0 write. DB는 임시 개발 시드이며 주문/결제/티켓 0건 정상. Vercel 보호 Preview 새 배포 READY, iad1; 최종 통합에서 DB와 가까운 sin1 및 실제 측정 검증.
- Toss Sandbox로 전환 후 보호 Preview 결제수단 API 응답: PROVIDER_WINDOW, CARD (SHINHAN), TOSSPAY, providerActivation UNVERIFIED. 실제 승인/모바일 복귀/MID 대조/취소·환불 미검증. 테스트 키만, 본인확인은 Mock.
- Work 보고: 기존 Google 서비스 계정으로 readonly OAuth 발급, TEST Orders 헤더 12개 정확히 일치, Windows 사용자 DPAPI에 키 안전 저장. Sheets 실제 Worker 전달/재시도/중복 및 Preview 자격증명 연결 미검증; 쓰기 flag off. 출시 전 기존 메일 보관 키 회전 및 폐기 별도 승인.
- Work 보고: 로컬 실제 Neon **owner direct** 연결로 네 Cron 경로 무인증 401·인증 200, 무인증 원장 0, 인증 성공 원장 3. 주문/결제 복구 대상 0건. 56 관련 테스트 통과 및 임시 fixture 누락 감지, 중복 알림 방지, 내부 실패 판정, 잘못된 ack 후 RETRY, 같은 키로 SENT 검증. 외부 수신처/정기 schedule/제한 runtime 역할의 배포 경로 미검증. 모니터 자기 중단 감시와 수신처 idempotency는 출시 전 설계 필요.
- F가 백엔드·통합·C 정책·인프라, A-1 고객/B 데이터, A-2 관리자, D 사업자·재단·외부 계약, E 독립 QA. A 개별 완료 → A-1/A-2 UX 공동 검수 → F 전체 통합 → 보호 Preview/실제 공연 리허설 데이터 → 전체 E2E 및 E 독립 QA → 사용자 체험/수정. 사용자 승인 전 A 병합 금지, 운영/실결제/유료 변경 금지. 12/12 홍보 공개, 12/25 희망 예매는 각각 별도 승인 및 출시 게이트.

---

## 2026-12-03 KST — F protected rehearsal

Track F now owns the inherited Track C operating policy and the technical infrastructure. Track D owns business, foundation and contracts. A-1 owns the customer experience and performance inventory. A-2 owns the admin experience. E performs independent QA after integration. See the [F protected rehearsal record](tracks/F_PROTECTED_REHEARSAL.md) for the local candidate and external verification gates.

## 2026-12-02 KST — D → F technical ownership accepted (historical handoff)

F is the sole technical owner of backend, Neon/Prisma and database permissions/backups/restore, Vercel/deployment/configuration/security, Google Sheets/Outbox, scheduling/monitoring/alerts, future Toss/NICE engineering and technical validation. D is business registration, foundation/seller entity, commercial contracts/screening and obtaining vendor requirements only; no technical delegation back to D. A-1 owns customer frontend plus B performance data; A-2 owns admin frontend; C remains independent pending owner discussion Dec 3; E independent final QA after F integration. No new policy decisions here. Plan A automatic PG remains primary, actual Toss/NICE activity deferred; Plan B bank transfer separate later, not started. Dec 6 target: one protected isolated test service using mock payment/identity, not public sales. Dec 12 publicity and Dec 25 sale remain conditional.

Read [D technical handoff](tracks/D_TO_F_HANDOFF_20261202.md), [frozen evidence ledger](tracks/D_EXTERNAL_INTEGRATIONS.md), [F acceptance and current execution plan](tracks/F_D_ACCEPTANCE_20261202.md). Exact prior code baseline a048949, CI 46864712560 check/db success (1193 unit + 1015 PostgreSQL per F evidence). This documentation change does not certify a new CI run or runtime. Historical D engineering assignments below are superseded. Preserve branches, pilots and snapshots; no production/shared DB changes, protection bypass, real payment, paid upgrades or credentials disclosure. Reconcile existing Work local changes before subsequent code integration.


> **2026-12-02 최신:** 1회 최대 10매, 동일 회차 누적 한도 없음(D-006 개정). `30cb340` 통합 CI 2,199개 통과. 신규 운영 보완 묶음 `7ff2fb3` 및 후속 CI는 [F_BATCH_20261202](tracks/F_BATCH_20261202.md) 참조. 실제 Preview DB migration / 외부 연결 / 판매 개시는 미완료. 아래 과거 기준점은 이력이다.

## Release planning clarification — 2026-12-01

User clarified December 12, 2026 is an internal development target and tentative publicity-only website launch; December 25, 2026 is the tentative actual booking opening. Neither is a production deployment/paid-sales authorization. Continue backend integration and separate approved policy implementation; confirm actual dates with A/B/C/D/E before opening. Publicity-only launch must not enable real booking or payment.

## Track F verified code checkpoint — 2026-12-01

`c3664209676f30f6f0740ca74c061e3b43a4925c`: [CI 46658718313](https://github.com/kkkkmini/NAZIR/actions/runs/46658718313), 1183 unit + 1005 PostgreSQL tests passed; check/db success. This is a verified code checkpoint, not final integration acceptance or launch readiness. Track C release scope subsequently approved at 9514a64d: see [approved next-release scope](tracks/C_POLICY_CHANGE_20261201.md) and historical [impact map](tracks/F_PENDING_C_CHANGES_20261201.md). Preserve old-policy integration verification first; separately implement 10/order and removal of cumulative cap. Fee engine deferred; legal review/publication/activation remain gated. No quantity/refund policy code change in this batch.


## Track F latest verified baseline and next batch — 2026-11-30

Verified integration `1bd1a9d`: CI [46435733421](https://github.com/kkkkmini/NAZIR/actions/runs/46435733421), 1136 unit + 963 PostgreSQL tests (2099 total), all check/db and Vercel success. F01/F02 automated validation complete, F03 main persisted-history/worker tests pass; remaining excess paths not fully covered. C `d2bc218` policy copied and canonical decisions updated. This subsequent batch adds SUPER_ADMIN-only PG execution recording endpoint (not actual PG cancellation or refund completion) and approved retry parameters without runtime activation; CI pending. F04 cumulative mirror v2 migration/settlement, F05 MFA/approval/verification, F06 replay persistence still open. See INTEGRATION_BACKLOG.md. D/E sequencing and production gates unchanged.


## Track F 집중 작업 — 2026-11-30

사용자 승인: A/B/C/G 계속, D 외부 계약·환경 사전 준비만, E 테스트 계획·기준 준비만 진행. 실제 D 연동 및 E 독립 QA는 F 통합 보완 기준점 이후 순차 진행한다(G의 격리된 결제 검증은 계속). 상세 작업/게이트: `docs/project/INTEGRATION_BACKLOG.md`. Step 9 브랜치 및 활성/고유 작업 보존. 현재 연결 도구에는 브랜치 삭제 기능이 없어 실제 삭제하지 않았다.

## 최신 통합 기준 — 2026-11-30 (아래 모든 과거 스냅샷보다 우선)

공식 통합 브랜치 `claude/nazir-integration`의 검증된 코드 기준점은 `6eeac1e8577144867bb524dc8c79a45fb97ce146`이다. Step 1~9 코드 병합 완료. [CI 46425973478](https://github.com/kkkkmini/NAZIR/actions/runs/46425973478)에서 check/db 모두 성공, 로그 기준 Unit 1,121/1,121 (59 files), PostgreSQL 953/953 (47 files), lint/typecheck/build/bundle/Prisma validate 성공. 이는 자동 테스트 성공이지 실서비스 운영 준비 완료가 아니다.

| 영역 | 병합 근거 | 남은 게이트 |
|---|---|---|
| Step 6·7 | 290b23d, CI 46413512018 | 실제 Toss/NICE, 프론트 E2E, 복구·접근 경합 |
| Step 8 | 1d41e03, RC-09/09b 검증 보완 2db47e3, CI 46425202291 성공 | 실제 환불 실행/재검증, 관리자 MFA/정책, Outbox 계약 |
| Step 9 | 6942516 포함, merge 6eeac1e, CI 46425973478 성공 | Preview 환경 이전, 실제 Sheets 인증/쓰기, 운영 안정성, PG 대사 및 Cron |

### Step 9 이관 및 브랜치 보존 (사용자 전달 최종 인수인계)
- PostgreSQL 정본, Sheets 비동기 미러. Preview 쓰기는 운영용 구현이 아니다. 서비스 계정과 테스트 Sheet 편집 권한 및 anyone 권한 없음은 Drive 메타데이터로 확인; NAZIR 서버 토큰/읽기/쓰기, 격리 DB, 가상 주문, 전송 완료/중복/복구는 미검증. 키 교체 여부 확인 필요. 비밀값을 조회·출력·저장하지 않는다.
- `src/server/outbox/sheets-preview.ts`는 현재 `gpt/nazir-step9-outbox` 브랜치에 고정되어 있다. 통합 Preview에서 실행 가능하게 조정할 때 인증, 격리된 승인 DB/Sheet, 승인된 가상 주문, Production 차단, 기본 쓰기 비활성화를 유지한다. Vercel 환경 설정 이전 및 실제 E2E 검증 전까지 **`gpt/nazir-step9-outbox` 삭제 금지**.
- Track F: Step 6~9 계약(결제 projection, 조회/확인서, 환불 이벤트, DEAD 재처리/audit/lease/순서), Preview guard, 문서 및 회귀 검증. Track D: Vercel/Neon/Sheets 실제 인증·연동, PG 대사 및 인프라. Track C: Q-014/Q-038/E-011, review/보존/접근 정책. Track E: 실제 E2E, 동시성/중복/장애/관리자 재처리 검증.
- 운영 Sheets의 고정 행/영구 이벤트 표식, 지연 요청·버전·Named Range 용량·시퀀스·시트 교체·직접 수정 위험 검증 필요. 실제 PG report retrieval 및 review 연결, Production MOCK CRITICAL 처리 미완료. Production 활성화/배포 별도 승인.
- 17개 브랜치 조사 기준: 병합 이력 포함 11개 중 Step 9는 환경 의존으로 보존, 나머지도 활성 세션/미푸시 작업 확인 후 삭제. 고유 커밋이 있는 `claude/elegant-pasteur-i0mjlt`, `claude/vigilant-bardeen-h47xhi`는 보존. `main`, 공식 통합 및 Track B/D 활성 브랜치 보존. Track G 기존 Claude 실제 결제 안정화 로컬 작업의 정확한 원격 반영/브랜치 확인 전 삭제 금지.
- 다음 단계: 통합 보완(Preview guard 및 계약 감사), Track D 환경 이전/실연동, 정책 확정, 전체 검증. 참고 `docs/STEP9_OUTBOX_HANDOFF.md`, `docs/STEP9_SHEETS_LIVE_PLAN.md`, `docs/STEP8_ADMIN_HANDOFF.md`, `docs/STEP6_7_INTEGRATION.md`.

## 최신 병렬 개발 현황 — 2026-11-29 (이 절이 아래의 과거 스냅샷보다 우선)

이 절은 2026-11-29에 원격 GitHub 브랜치와 Step 7 CI 실행을 확인해 갱신했다. 아래의 2026-11-28 기준 기록 중 Step 6~9가 미착수라고 적힌 부분은 당시 스냅샷이며 현재 상태로 사용하지 않는다. 브랜치별 코드가 통합되었다는 뜻은 아니다.

### 현재 브랜치 기준점

| 영역 | 원격 브랜치 | HEAD | 상태 |
|---|---|---|---|
| 통합 기준 | `claude/nazir-integration` | `59812563f3384174547ef9cbd33b801b894d59fb` | 공통 시작 기준보다 14커밋 뒤. Step 6 Unit 4 및 Step 7~9 독립 작업은 아직 미포함 |
| Step 6 | `claude/nazir-step6-payments` | `f2105eb825641f37b8ae4858e8c950903ebfb664` | Unit 4 결제 시작 API·Toss 결제창까지 보고 완료. Unit 5~7은 원격 브랜치에 아직 반영되지 않은 상태로 확인 |
| Step 7 | `gpt/nazir-step7-orders` | `5925e44035ff585b4a6d2b597665fbb84d38d8b5` | 독립 개발 및 해당 HEAD CI 검증 완료. 통합 대기 |
| Step 8 | `gpt/nazir-step8-admin` | `467a5e934baaed4f8b6879e4b54e521c0c339df2` | 관리자 인증·감사 기반 초기 구현 커밋 확인. 진행 중, 전체 완료 및 해당 HEAD CI 미확인 |
| Step 9 | `gpt/nazir-step9-outbox` | `1dd7cc5a33394563b5af579eaebc6f07f4292dcb` | Outbox/Worker·Sheets 조사 및 일부 구현 커밋 진행 중. 최신 HEAD의 전체 CI는 미확인 |

Step 6~9 작업 브랜치의 공통 시작점은 `f2105eb825641f37b8ae4858e8c950903ebfb664`다. 각 브랜치는 독립 개발 중이며 이 문서 갱신 시점에 Step 7~9의 병합은 수행되지 않았다.

### Step별 최신 상태

| Step | 기능 | 최신 상태 | 통합 여부 |
|---|---|---|---|
| 1~5 | 기반·조회·인증·주문 생애주기 | 기존 구현 완료 보고 유지. 실환경 검증은 별도 | 통합 브랜치의 과거 기준에 Step 5 포함 여부는 기존 §1~§3 기록 참조 |
| 6 | 결제·Toss·승인·복구·Webhook | Unit 4까지 원격 반영. Unit 5~7 미완료 | 통합 대기 |
| 7 | 주문 접근·목록·상세·모바일 확인서 API | 독립 개발 완료, CI 성공 | 미통합 |
| 8 | 관리자 인증·감사·관리 API | 초기 인증·감사 기반 구현 중 | 미통합 |
| 9 | Outbox·Sheets·정합성·PG 대사 | Unit 1~3 계열 진행 중. 실제 Sheets 쓰기·운영 활성화는 미완료 | 미통합 |
| 10 | NICE·PG 실운영 및 Go/No-Go | Step 6 및 운영 게이트 이후 | 미착수 |

### Step 7 독립 완료 상세

- 브랜치: `gpt/nazir-step7-orders`
- HEAD: `5925e44035ff585b4a6d2b597665fbb84d38d8b5` (공통 시작점 대비 3커밋 ahead, behind 0)
- 구현: 주문 접근 권한 검증, 주문 목록 조회, 주문 상세 조회, 모바일 예매 확인서 조회, 개인정보 마스킹, 접근 목적별 행동 제한, 부분 환불 티켓 조회 projection.
- 신규 테스트: 보고 기준 58개.
- CI 실행: [Run 46268600173](https://github.com/kkkkmini/NAZIR/actions/runs/46268600173) — 해당 HEAD에서 `check` 및 `db` 작업 모두 success.
- CI 로그에서 확인한 결과: Unit 972 passed (38 files), PostgreSQL DB 850 passed (35 files). Lint, typecheck, Prisma validate, production build 및 client bundle 검사는 `check` 작업에 포함되어 성공했다.
- DB schema, 공통 CI 설정, Step 5 쓰기 경로, 다른 작업 브랜치는 Step 7에서 변경하지 않았다고 보고됨. Step 7 인수인계: `docs/STEP7_HANDOFF.md`.
- 아직 통합하지 않은 검증: 프론트 연결, Step 6 결제 상태와의 E2E, Step 8 부분/전체 환불 ledger와의 통합, 접근 세션 폐기와 조회의 동시성 경합.

### Step 8·9 진행 상황 구분

- Step 8 최신 HEAD `467a5e9`: 관리자 login/logout/me Route, 관리자 dependency wiring, 감사 로그 기반 등 초기 코드 변경이 확인된다. 브랜치 전체 테스트 성공이나 완료 상태는 아직 확인하지 않았다. 관리자 MFA·권한 관련 Q-015 등 미결 정책을 임의로 확정하지 않는다.
- Step 9 최신 HEAD `1dd7cc5`: Outbox/Sheets의 Worker·lease·retry 및 read-only consistency/reconciliation 방향의 변경이 진행 중이다. 중간 SHA `9a27e1a`에 대한 CI 성공 기록(Unit 952, DB 852)은 확인되지만, 현재 HEAD `1dd7cc5`의 CI 결과로 간주하지 않는다. 실제 Sheets write, production schedule, 관리자 Review Case 처리, PG report 연동은 완료로 표시하지 않는다.

### 통합 운영 원칙

1. 각 Step은 전용 Feature Branch에서 독립 구현·테스트·Commit/Push한다.
2. 기능 단위로 PR을 만들고, 해당 PR의 정확한 HEAD에 대한 CI와 diff/API/DB 검토가 끝난 뒤 순차 통합한다.
3. 개발 브랜치 간 무단 merge/cherry-pick 금지. 공통 API·Schema·Migration·결제 상태·인증 정책 변경은 통합 관리 세션에서 조율한다.
4. Step 7은 독립 완료지만 아직 통합되지 않았다. Step 8·9는 진행 중이며 완료로 취급하지 않는다.
5. CI 성공은 해당 SHA의 자동 검사 성공만 뜻하며, Toss/NICE/Google 실서비스·Vercel/Neon 운영 환경 E2E 완료를 뜻하지 않는다.


> 기준일: 2026-11-28  
> 세션이 바뀌어도 프로젝트의 실제 구현 위치와 미통합 상태를 혼동하지 않기 위한 공통 현황판.  
> **이 문서는 상태 요약이며 정책·DB·API·아키텍처의 정본이 아니다.** 세부 규칙은 아래 연결된 원본 문서를 따른다.

## 1. 현재 기준점

| 영역 | 브랜치 | 기준 커밋 | 상태 |
|---|---|---|---|
| main | main | e43d74a | Step 2 기준 |
| 프론트·백엔드 통합 | claude/nazir-integration | eb18d840c43299422b4e8dd10d931ef6cb24ceaa (Step 5 merge) | 프론트 UI + 백엔드 Step 3·4·5 코드 통합. 로컬·원격 HEAD 일치, 작업 트리 clean |
| 최신 백엔드 | claude/pensive-allen-5djvof | 8b27bb345b86d0bba90da46c7ee9f8328ba6588f | Step 5 주문 생애주기 구현. 통합 브랜치에 병합 완료(eb18d84) |
| 프론트 디자인·예매 UI 원본 | claude/amazing-noether-2z1zrh | 6d8ea32 | 통합 브랜치에 반영된 프론트 기준점 |

**중요:** 위 커밋은 서로 다른 브랜치의 기준점이다. 2026-11-28 기준 Step 5(8b27bb3)는 통합 브랜치에 `--no-ff` 병합(eb18d84)되어 통합 브랜치가 프론트 + Step 3·4·5의 통합 코드 상태다. **코드 통합 완료이며 Preview·운영 DB 적용이나 실환경 검증 완료를 뜻하지 않는다.**

- 통합 브랜치 이력: 1e71ef5(통합 1단계 merge) → 0ae34c2(문서) → e1ab222(통합 2단계: 공통 셸·정책 경로) → 2d9f95d(A3-1·A3-3 공개 카탈로그 조회 연결) → bd708cd(Step 4 본인인증 프론트 연결) → eb18d84(Step 5 merge).
- 2026-11-28 병합 직전 fetch로 Step 5 브랜치 HEAD가 8b27bb3이고 사전 점검 이후 새 커밋이 없음을 확인했다. 병합 후 `git push origin claude/nazir-integration`(일반 push, bd708cd..eb18d84, 14개 커밋)으로 원격에 반영했고 로컬·원격 HEAD가 eb18d84로 일치한다.
- main은 별도 승인 없이 변경하지 않는다.

## 2. 개발 단계 현황

| Step | 기능 | 현재 상태 |
|---|---|---|
| 0–0.5 | 기존 문서 조사·기술 검토 | 완료 |
| 1–2 | 기반·PostgreSQL 스키마 | 구현 완료로 기록됨. main 기준 및 브랜치 반영 상태는 별도 확인 |
| 3 | 공연·회차·좌석 조회 | 코드 구현 완료. 관객 화면 A3-1(회차)·A3-3(좌석, 조회 전용) 연결(2d9f95d) |
| 4 | 본인인증·인증 세션 | Mock 기준 기능 완료. 관객 프론트(A3-2·A4-1·A7) API 연결 완료(bd708cd, local/test에서 `NAZIR_IDENTITY_FLOW=live` 옵트인). NICE 실연동 전이라 staging/production에서는 인증 시작 불가(fail-closed) |
| 5 | 주문 생성·좌석 점유·만료·취소·재예약 | 통합 브랜치에 코드 병합 완료(eb18d84). Preview DB migration 미적용, 실환경 미검증. 관객 화면(A3-3 좌석 확보·A3-4·A3-5)은 아직 개발용 데이터 |
| 6 | 결제·Toss·Webhook·티켓 발급 | 미착수 |
| 7 | 주문 목록·모바일 확인서 | 미착수 |
| 8 | 관리자·환불·운영 복구 | 미착수 |
| 9 | Outbox·Sheets·정합성 검사 | 미착수 |
| 10 | NICE·PG 실연동 및 운영 검증 | 미착수 |

Step 3~5의 “구현 완료”는 코드·테스트 보고 기준이며, 운영환경에서 검증 완료를 뜻하지 않는다.

## 3. Step 5 복원 요약

백엔드 Step 5는 다음 다섯 단위를 포함한다.

1. 예약 트랜잭션 실행기, READ COMMITTED, 잠금·타임아웃·제한 재시도.
2. 좌석·Hold 무결성 DB 방어.
3. 주문번호 NZ-YYYYMM-NNNNNN, PostgreSQL 전역 Sequence.
4. 주문 생성 API, 원자적 다중 좌석 점유, 구매 한도, Idempotency, 주문 접근 세션.
5. expireOrder, 주문 생성 전 사전 정리, 정기 만료 API, 취소·재예약.

백엔드 보고서 및 Step 5 브랜치 문서에 기록된 테스트 결과:
- Unit 497 passed.
- PostgreSQL DB tests 716 passed.
- EX 16, PC 9, JOB 7, CN 18 테스트 그룹 통과(각 3~5회 반복 보고).
- Unhandled Errors 0, Connection Leaks 0.
- Lint, typecheck, Prisma validate, build, bundle check, diff check 통과 보고.

**검증 범위 주의:** 위는 2026-11-26 백엔드 세션의 실행 보고 및 TEST_PLAN.md 기록이다. Neon Pooler 및 Vercel Preview/Production 실환경 검증은 완료된 것으로 간주하지 않는다.

**통합 후 재검증(2026-11-28, 통합 브랜치 eb18d84, 이 세션의 로컬 컨테이너에서 실행):**
- lint 오류 0개(기존 경고 1개), typecheck 통과, unit 550 passed, DB tests 716 passed(로컬 격리 PostgreSQL `nazir_test`), Turbopack build 통과, `check:bundle` 통과.
- 본인인증 브라우저 E2E 21개 통과(test 환경·Mock Provider, 임시 DB에서 실행 후 삭제): 인증 시작 → Mock → callback → claim → A7, 새로고침 시 기존 세션 확인, A4-1 LOOKUP 세션 확인·10분 안내, 세션 만료.
- 화면 회귀: 320px·375px·데스크톱 3개 뷰포트, 주요 19개 화면, 가로 넘침 0px, 콘솔 오류 없음(404 화면의 문서 404 응답 기록 제외).
- Preview·실환경 검증 아님. 주문·좌석 점유·취소·만료는 DB 테스트로만 검증되었고 화면 연결 및 Preview 검증은 미실시.

## 4. Step 5 이후 핵심 미결정·위험

| 항목 | 현재 기록 | 취급 |
|---|---|---|
| Q-011 | 결제 시작 시 최소 잔여 Hold 시간. 60초는 권장안 | 사용자 확정 전 임의 확정 금지 |
| Q-035 | 성공한 주문만 주문 생성 rate limit에 포함. 실패 요청 반복 남용 방어는 별도 미구현 | 실판매 전 선행 과제 |
| Q-037 | 취소·만료 주문의 접근 세션은 현행 유지(읽기 전용)로 구현, 최종 정책 미결정 | 사용자 결정 필요 |
| Q-038 | Cron 주기 및 staging/production의 CRON_SECRET 필수화 미결정. vercel.json 미추가로 기록 | 이전 대화 합의와 저장소 정본의 차이를 재확인·문서화 |
| M8 / DB Pool | Neon Pooler·Vercel 인스턴스 한도에 맞춘 운영 수치 미확정. staging/production은 시작 시 `NAZIR_DB_POOL_MAX`·`NAZIR_DB_CONNECTION_TIMEOUT_MS`·`NAZIR_DB_IDLE_TIMEOUT_MS`·`NAZIR_DB_STATEMENT_TIMEOUT_MS`·`NAZIR_DB_LOCK_TIMEOUT_MS`·`NAZIR_DB_TX_MAX_WAIT_MS`·`NAZIR_DB_TX_TIMEOUT_MS` 7개를 요구(미설정 시 기동 거부) | Preview 기동 전 사용자 준비 필요. 실환경 확인 전 Production 준비 완료 금지 |
| Step 5 migration | `20261128120000_seat_hold_invariants`, `20261129120000_order_number_sequence` 2개가 통합 브랜치에 추가됨. Preview·운영 DB 미적용 | 별도 사용자 승인 후 적용 |
| A-047 | Vercel Preview의 실제 전달 IP 헤더 검증 및 만료 카운터 정리 스케줄 미완료로 기록 | Preview 실측 필요 |
| 외부 연동 | NICE 계약·DI 제공 범위, Toss Sandbox 키·실제 연결 상태 미확인 | 확인 전 실연동 완료로 표시 금지 |

## 5. Step 6 결제 구현 시 반드시 보존할 기준

정본은 docs/DECISIONS.md, docs/DATABASE.md, docs/API_SPEC.md, docs/ARCHITECTURE.md, docs/PROVIDERS.md, docs/TEST_PLAN.md다. 백엔드 Step 5 브랜치의 최신 내용을 확인한 후 구현한다.

- Step 5 주문·좌석·Hold·쿼터 로직을 다시 만들지 않는다. 기존 서비스를 기반으로 확장한다.
- 전역 DB 잠금 순서: purchase_quotas → orders → payments → refunds → session_seats(ID 오름차순) → seat_holds → tickets.
- 외부 PG 호출은 DB 트랜잭션 밖에서 한다. 트랜잭션은 READ COMMITTED, 만료 판단은 DB 시각 기준.
- Tx1에서 주문·결제·Hold를 확인/보호하고 COMMIT → 트랜잭션 밖 Toss confirm → Tx2에서 승인 결과·좌석 판매·티켓 발급을 원자적으로 반영.
- 응답 불명확 시 좌석 보호를 유지한다. 3분 경과만으로 실패 처리·좌석 해제·재결제를 허용하지 않는다. UNKNOWN은 PG 재조회로 해소한다.
- Webhook 본문만으로 결제 성공을 확정하지 않는다. 서명·중복 확인 후 저장하고, PG 조회 결과를 기존 상태 반영 규칙과 대조한다.
- 승인 증거 컬럼은 DB 불변 제약을 따른다. Tx2에서 승인 증거 필드를 한 UPDATE 문장으로 함께 기록해야 한다.
- Idempotency 소유 주체 해시는 A-054의 도메인 분리 SHA-256 기준이다. 이전 문서의 오래된 HMAC 표현을 근거로 되돌리지 않는다.
- Mock은 local/test 전용. NICE 미승인 상태에서 실판매 금지.

## 6. 프론트·백엔드 통합 상태

통합 브랜치에는 프론트 UI와 백엔드 Step 3·4·5가 반영되어 있다(eb18d84).

| 화면 | 연결 상태 |
|---|---|
| A1 | 정적 콘텐츠 유지(사용자 결정) |
| A3-1 회차, A3-3 좌석 | 공개 카탈로그 서비스 연결(2d9f95d). A3-3은 조회 전용(선택·확보 비활성). 데이터 출처: staging/production은 DB(없으면 준비 중), local/test는 기본 [DEV] 데이터·`NAZIR_CATALOG_SOURCE=db` 옵트인 |
| A3-2·A4-1·A7 본인인증 | Step 4 API 연결(bd708cd): bootstrap → 인증 시작 → callback → claim → 세션 확인. local/test는 `NAZIR_IDENTITY_FLOW=live` 옵트인(기본은 [DEV] 미리보기), staging/production은 NICE 미구현으로 시작 불가 |
| A3-3 좌석 확보, A3-4·A3-5 | 개발용 데이터. Step 5 API(`POST /orders`·취소)는 통합됐으나 `GET /orders/{id}`·`my-quota`가 없어 미연결 |
| A4-2·A4-3 | 개발용 샘플(Step 7 미착수). A4-1은 유효한 LOOKUP 세션이 있으면 재인증을 요구하지 않는 임시 처리 |

**통합 2단계(공통 셸·정책 경로, 2026-11-27, 커밋 e1ab222):**
- 정책 경로를 백엔드 라우트(`/terms`·`/privacy`·`/refund-policy`·`/business-info`)로 통일. `/policies/{terms,privacy,refund}`는 삭제하고 `next.config.ts`에서 307 리다이렉트. `/policies/support`(고객 문의)는 대응 백엔드 화면이 없어 유지.
- 공통 셸 `src/components/site/site-shell.tsx`(프론트 헤더·푸터, 화이트). 백엔드 `SiteChrome.tsx` 삭제, 정책·사업자 정보·404·오류 화면을 셸 안에 표시. 사업자 정보 원본은 `src/components/site/business-info.ts` 하나.
- 예매 화면 UI 변경 없음(A3-4 환불 규정 링크 주소만 변경).
- 검증(2026-11-27, 이 세션에서 실행, 로컬 컨테이너): `npm run check`(lint 오류 0·경고 1 기존, typecheck, unit 425 passed), `test:db` 506 passed(로컬 격리 PostgreSQL `nazir_test`), `build`, `check:bundle` 통과. 로컬 서버 브라우저 E2E: 예매·조회 흐름 18단계(데스크톱·모바일), 정책·404·오류 화면, 리다이렉트, staging 모드에서 [DEV]·Mock API 미노출. Preview·실환경 검증 아님.
- 커밋 e1ab222로 반영·push 완료.

통합 시에는 코드만 cherry-pick/merge하지 말고 다음을 함께 대조한다.
- DB migrations 및 Prisma schema
- 주문·좌석·Hold 서비스와 트랜잭션 헬퍼
- API 경로·요청/응답 계약과 프론트 adapter/loader
- 환경변수·Provider 설정
- 테스트 및 문서
- 좌석 배치도 등 중복 구현(Site shell·정책 페이지 중복은 통합 2단계에서 정리 완료)

Step 5 통합(2026-11-28): 사전 점검에서 Step 5와 통합 브랜치의 공통 변경 파일 0개, `git merge-tree` 충돌 없음을 확인한 뒤 `--no-ff`로 병합했다(eb18d84). main 병합·rebase·force push는 별도 사용자 승인 없이 수행하지 않는다.

**남은 작업(각각 별도 승인):**
- Preview DB pool 변수 7개 준비(사용자 조치).
- Q-038 결정(정기 만료 작업 주기, staging/production `CRON_SECRET` 필수화). `vercel.json`(Cron 일정)은 아직 없다.
- Step 5 migration 2개를 Preview DB에 적용.
- Preview 환경에서 실제 주문·좌석 점유·취소·만료 검증.
- 관객 화면의 Step 5 연결(A3-3 좌석 확보·A3-4 취소)은 `GET /orders/{id}`·`my-quota` 해결이 전제.

## 7. 정본 문서 안내

| 목적 | 정본 |
|---|---|
| 사용자 정책·채택안·미결정 | docs/DECISIONS.md |
| DB 구조·상태·트랜잭션·잠금 | docs/DATABASE.md |
| API 계약 | docs/API_SPEC.md |
| 모듈·Tx1/Tx2/Tx3·Provider 구조 | docs/ARCHITECTURE.md |
| 단계별 구현 현황·다음 Step | docs/IMPLEMENTATION_PLAN.md |
| 테스트 시나리오·결과 기록 | docs/TEST_PLAN.md |
| NICE·Toss 공식 근거 및 확인 수준 | docs/PROVIDERS.md |
| 프론트 IA·사용자 흐름·디자인 기록 | docs/design/ |

각 브랜치의 문서는 그 브랜치의 구현 상태를 반영한다. 브랜치 간 내용 차이를 확인하지 않고 한쪽 문서를 다른 쪽의 정본으로 간주하지 않는다.

## 8. 마지막 확인 한계

다음은 이 현황판 작성 시점에 완료로 단정하지 않는다.
- Preview DB migration 적용 및 Preview 기동(DB pool 변수 포함)
- Neon Pooler 실제 연결·잠금·지연 trigger 검증
- Vercel Preview 보호·환경변수 범위·IP 헤더·함수 실행 시간 검증
- Toss Sandbox 실제 결제와 NICE 실연동
- Preview 환경에서 주문·좌석 점유·취소·만료 E2E

(통합 브랜치 전체 테스트 재실행·병합 후 빌드·로컬 브라우저 E2E는 2026-11-28 eb18d84 기준으로 수행했다. §3 참고)

상태가 바뀌면 날짜·브랜치·커밋·실행 근거를 함께 갱신한다.


## 2026-12-01 — separate ten-seat policy candidate

Verified old-policy code checkpoint and separate candidate, remaining gates: [F_VERIFIED_CHECKPOINT_20261201](./tracks/F_VERIFIED_CHECKPOINT_20261201.md). Candidate is not merged or deployed; exact CI must be checked.


## 2026-12-02 grouped Track F work

Ten-seat candidate 30cb340 CI verified SUCCESS and fast-forwarded to integration. Latest grouped work, limitations and launch gates: [F_BATCH_20261202](tracks/F_BATCH_20261202.md). New code CI must be verified. No shared migrations or external activation.
