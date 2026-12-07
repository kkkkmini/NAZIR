# 2026-12-07 — latest manual-transfer resume pointer

**Read [F_MANUAL_TRANSFER_RESUME](tracks/F_MANUAL_TRANSFER_RESUME.md) first.** It is the current single-session handoff. Earlier entries below are historical. Query current remote SHA/CI before modifying code.

# 2026-12-07 — active transition handoff

For the manual-transfer candidate, read [F_MANUAL_TRANSFER_LAUNCH_20261207](tracks/F_MANUAL_TRANSFER_LAUNCH_20261207.md) first. It overrides earlier release dates and provider choices. Historical PG/NICE work below is preserved. Do not activate sales until all gates pass.

# NAZIR — SESSION HANDOFF

## 2026-12-06 KST — Track F 단일 총괄 및 통합 후보 (현재)

A-1·A-2 독립 개발은 종료했다. 로컬 통합 후보와 BE-01~37 대조는 [F 통합 후보](tracks/F_INTEGRATED_PREVIEW.md)를 기준으로 본다. 보호 Preview 및 DB 기반 전체 검증은 진행 중이다. 아래 개별 검토 대기 기록은 인수 전 이력이다.

## 2026-12-06 KST — 새 Track F 세션 시작점 (이전 절 superseded)

새 세션은 이 파일과 [CURRENT_STATE](CURRENT_STATE.md), [INTEGRATION_BACKLOG](INTEGRATION_BACKLOG.md), [BRANCH_REGISTER](BRANCH_REGISTER.md) 최신 절부터 읽는다. 필요 시 [F_PROTECTED_REHEARSAL](tracks/F_PROTECTED_REHEARSAL.md)의 증거와 [DECISIONS](../DECISIONS.md), [API_SPEC](../API_SPEC.md), [DATABASE](../DATABASE.md), [TEST_PLAN](../TEST_PLAN.md), [ARCHITECTURE](../ARCHITECTURE.md), [PROVIDERS](../PROVIDERS.md)를 확인한다. 아래 절 및 과거 Step handoff는 이력이며 최신 지시를 덮어쓰지 않는다. 정책 충돌은 사용자 승인 기록과 DECISIONS로 해결하며 임의로 확정하지 않는다.

**착수 조건:** 사용자가 A-1/A-2 최종 개별 검토 완료를 보고할 때까지 두 브랜치를 병합/수정하지 않는다. 최신 원격 이름과 SHA, CI, 승인된 A 디자인/데이터/인수인계를 확인한다. 후보 코드 기준 `180f4b05b37bbe87d7426dee3c0840f999389d23`, 기존 보호 Preview와 test DB/비밀 저장소를 재사용하되 새 후보의 exact SHA와 scope를 확인한다. 브랜치 조사 중 A-2 이동 확인; 스냅샷을 고정 승인이 아닌 조회 시점 정보로 취급한다.

**실행:** ① A-1·A-2 디자인/UX 공동 검수 ② F 코드와 통합 후보 생성 및 충돌·API/DB 호환 검증 ③ 승인된 200석·6회 리허설 데이터와 same-region Preview ④ 고객+관리자 전체 예매 QA 및 E 독립 감사 ⑤ 결제/Sheets/backup/scheduler/성능/보안 실제 증거 확보. A 세션 승인 없이 새로운 기능 개발이나 정책 변경 금지. 보고는 큰 작업 묶음 단위로, 실제 실행/근거/실패/미실행/다음 작업을 분리한다. 반복 승인 및 불필요한 CI/push 최소화. 실결제/Production/보호 해제/유료 전환/비밀 노출 금지.

**이관 후 첫 응답:** 최신 GitHub 상태와 세션의 A 승인 여부를 확인하고, 대기 상태라면 더 개발하지 않는다. 개별 완료 보고가 오면 승인된 SHA와 인수인계를 확인한 후 위 순서를 실행한다. 기존 Work에 미푸시 문서/코드가 있는지도 먼저 대조한다. 스케줄러/장애 수신처 상시 활성화는 별도 운영 결정.

---

## 2026-12-03 KST — F 보호 리허설 후보

[F 통합 정본과 보호 리허설](tracks/F_PROTECTED_REHEARSAL.md)에 SHA, 후보 변경, 검증 증거와 외부 격리 조건을 기록했다. F는 백엔드·C 운영 정책·인프라를 소유한다. D는 사업·재단·계약, A-1은 고객 화면·공연 좌석, A-2는 관리자 화면, E는 통합 후 독립 QA다.

## 2026-12-02 KST — D → F technical ownership accepted (current; overrides historical assignments)

F is the sole technical owner of backend, Neon/Prisma and database permissions/backups/restore, Vercel/deployment/configuration/security, Google Sheets/Outbox, scheduling/monitoring/alerts, future Toss/NICE engineering and technical validation. D is business registration, foundation/seller entity, commercial contracts/screening and obtaining vendor requirements only; no technical delegation back to D. A-1 owns customer frontend plus B performance data; A-2 owns admin frontend; C remains independent pending owner discussion Dec 3; E independent final QA after F integration. No new policy decisions here. Plan A automatic PG remains primary, actual Toss/NICE activity deferred; Plan B bank transfer separate later, not started. Dec 6 target: one protected isolated test service using mock payment/identity, not public sales. Dec 12 publicity and Dec 25 sale remain conditional.

Read [D technical handoff](tracks/D_TO_F_HANDOFF_20261202.md), [frozen evidence ledger](tracks/D_EXTERNAL_INTEGRATIONS.md), [F acceptance and current execution plan](tracks/F_D_ACCEPTANCE_20261202.md). Exact prior code baseline a048949, CI 46864712560 check/db success (1193 unit + 1015 PostgreSQL per F evidence). This documentation change does not certify a new CI run or runtime. Historical D engineering assignments below are superseded. Preserve branches, pilots and snapshots; no production/shared DB changes, protection bypass, real payment, paid upgrades or credentials disclosure. Reconcile existing Work local changes before subsequent code integration.


## 2026-12-01 최신 Track F 세션 이전 (이전 스냅샷보다 우선)

[실행용 인수인계](tracks/F_SESSION_HANDOFF_20261201.md)를 먼저 읽는다. 이전 직전 코드 기준 `6a15a77`, CI 46631196946 전체 성공. F05 MFA 로그인 연결부터 재개. F04~F10 독립 개발에 추가 승인 불필요; 큰 작업 묶음으로 구현/검증하고 종료한다. 문서 추가 커밋의 CI는 별도 확인. main/production 변경 금지.


## Track F latest verified baseline and next batch — 2026-11-30

Verified integration `1bd1a9d`: CI [46435733421](https://github.com/kkkkmini/NAZIR/actions/runs/46435733421), 1136 unit + 963 PostgreSQL tests (2099 total), all check/db and Vercel success. F01/F02 automated validation complete, F03 main persisted-history/worker tests pass; remaining excess paths not fully covered. C `d2bc218` policy copied and canonical decisions updated. This subsequent batch adds SUPER_ADMIN-only PG execution recording endpoint (not actual PG cancellation or refund completion) and approved retry parameters without runtime activation; CI pending. F04 cumulative mirror v2 migration/settlement, F05 MFA/approval/verification, F06 replay persistence still open. See INTEGRATION_BACKLOG.md. D/E sequencing and production gates unchanged.


## 최신 세션 인수인계 — 2026-11-30 (아래 과거 스냅샷보다 우선)

Step 1~9 공식 병합 완료. 검증된 코드 기준 `6eeac1e8577144867bb524dc8c79a45fb97ce146` / `claude/nazir-integration`. CI 46425973478 성공 (Unit 1121, PostgreSQL 953). 현재 상태 및 남은 게이트의 최신 요약은 `docs/project/CURRENT_STATE.md`의 2026-11-30 절을 따른다.

Step 9 독립 개발 종료, 실제 외부 연동 및 운영 검증 미완료. **`gpt/nazir-step9-outbox`는 Preview 환경 의존성 때문에 삭제하지 않는다.** 통합 Preview guard와 환경 이전, 승인된 격리 DB/Sheet의 실제 인증·쓰기·복구 검증 후에만 삭제를 재검토한다. Production 차단 및 기본 쓰기 비활성화 유지. 비밀값 조회/출력/기록 금지, 노출 가능 키 교체 여부 확인.

Track F가 Step 6~9 계약과 Preview guard를 조율하고, D가 외부 환경/실연동, C가 운영 정책, E가 QA를 담당한다. A 프론트, B 실제 공연 데이터, G 기존 Claude 결제 안정화는 별도 작업 유지. G 미푸시 작업 및 고유 커밋이 있는 브랜치를 보호한다. 공통 문서와 공식 브랜치는 F가 관리한다. main/Production은 별도 승인 없이 변경하지 않는다.

## 최신 세션 인수인계 — 2026-11-29 (아래 2026-11-28 스냅샷보다 우선)

### 현재 독립 개발 브랜치

| Step | Branch | Latest remote HEAD | 상태 |
|---|---|---|---|
| 통합 | `claude/nazir-integration` | `59812563f3384174547ef9cbd33b801b894d59fb` | 현재 기준 브랜치. Step 6 Unit 4 및 Step 7~9 미포함 |
| 6 | `claude/nazir-step6-payments` | `f2105eb825641f37b8ae4858e8c950903ebfb664` | Unit 4까지. Unit 5~7 진행 필요 |
| 7 | `gpt/nazir-step7-orders` | `5925e44035ff585b4a6d2b597665fbb84d38d8b5` | 독립 개발 및 해당 SHA CI 완료, 통합 대기 |
| 8 | `gpt/nazir-step8-admin` | `467a5e934baaed4f8b6879e4b54e521c0c339df2` | 관리자 인증·감사 기반의 초기 구현, 진행 중 |
| 9 | `gpt/nazir-step9-outbox` | `1dd7cc5a33394563b5af579eaebc6f07f4292dcb` | Outbox/Sheets 일부 구현 진행 중. 현재 HEAD CI 확인 필요 |

공통 시작 SHA: `f2105eb825641f37b8ae4858e8c950903ebfb664`. 작업 브랜치는 별개이며, 통합 브랜치에 병합되기 전까지 다른 브랜치의 구현을 사용 가능하다고 가정하지 않는다.

### Step 7 완료 사실

- 구현 범위: 주문 접근 권한, 주문 목록·상세 조회, 모바일 확인서 조회, 개인정보 마스킹, 부분 환불 티켓 projection.
- 인수인계: `docs/STEP7_HANDOFF.md` (Step 7 브랜치에서 읽을 것).
- 해당 HEAD CI: [46268600173](https://github.com/kkkkmini/NAZIR/actions/runs/46268600173), check/db 모두 success. 로그 확인: Unit 972/972, PostgreSQL DB 850/850.
- 미통합 검증: 프론트 연결, Step 6 E2E, Step 8 환불 ledger 통합, 접근 세션 폐기·조회 경합.
- Step 7은 완료/CI 성공/미통합 상태를 동시에 가진다. 이를 통합 완료로 표현하지 않는다.

### 통합 관리 지침

- 사용자는 각 GPT/Claude 세션에 매번 보고서를 복사하지 않는다. 각 세션은 작업 단위별 Commit/Push/PR과 테스트 근거를 자기 브랜치에 남긴다.
- 통합 관리 담당은 GitHub에서 최신 branch HEAD, PR diff, CI run을 직접 확인하고 병합 준비 여부를 판단한다.
- 병합 판단 결과는 READY / CONDITIONAL / BLOCKED로 구분한다. 검증하지 못한 테스트는 PASS로 계산하지 않는다.
- PR은 기능 단위로 제출하고, 검토가 끝난 PR부터 순차 통합한다. 모든 Step이 끝날 때까지 묶어두지 않는다.
- 공통 정본(API_SPEC, DATABASE, DECISIONS, ARCHITECTURE, TEST_PLAN)을 여러 브랜치에서 동시에 수정하지 않는다. 변경 제안은 해당 작업 브랜치 handoff/PR에 적고, 통합 시 한 번에 정리한다.
- Step 5·6 결제·주문 상태와 공통 Schema를 다른 Step이 임의로 변경하지 않는다.
- Step 9 중간 SHA의 CI 성공을 최신 HEAD 성공으로 간주하지 않는다.



> 기준일: 2026-11-28  
> 새 GPT/Claude 세션이 작업을 이어받기 위한 실행용 인수인계 문서.

## 1. 먼저 읽을 것

1. docs/project/CURRENT_STATE.md — 브랜치별 기준점, 구현 단계, 미통합 상태, 미결정·위험.
2. docs/CLAUDE_HANDOFF.md — 공통 작업 프로토콜 및 금지 사항.
3. 현재 작업 브랜치의 정본 문서:
   - docs/DECISIONS.md
   - docs/DATABASE.md
   - docs/API_SPEC.md
   - docs/ARCHITECTURE.md
   - docs/IMPLEMENTATION_PLAN.md
   - docs/TEST_PLAN.md
   - docs/PROVIDERS.md
4. 프론트 화면/흐름 작업이면 docs/design/00_STATUS.md, 01_IA.md, 02_USER_FLOW.md, INTEGRATION_NOTES.md도 확인한다. 이 문서들은 작성 당시의 설계 기록일 수 있으므로 현재 코드 상태와 구분한다.

## 2. 현재 작업 기준

- 프론트·백엔드 통합 브랜치: claude/nazir-integration — 기준 커밋 eb18d840c43299422b4e8dd10d931ef6cb24ceaa(2026-11-28 Step 5 merge, 원격 push 완료).
- 최신 백엔드 Step 5: claude/pensive-allen-5djvof — HEAD 8b27bb345b86d0bba90da46c7ee9f8328ba6588f(2026-11-28 fetch로 확인).
- Step 5는 2026-11-28 통합 브랜치에 `--no-ff`로 병합(eb18d84)·push되었다. **코드 통합 완료**이며 Preview DB migration 2개는 미적용, Preview 실환경 검증(주문·좌석 점유·취소·만료)은 미실시다. 통합 후 검증 결과와 남은 작업은 CURRENT_STATE.md §3·§6을 따른다.
- Step 6 결제는 미착수다. 결제 DB·API·아키텍처 설계가 이미 있으므로 먼저 해당 정본을 읽고 구현 범위를 확정한다.
- main은 e43d74a 기준이며, 별도 승인 없이 변경하지 않는다.

## 3. 다음 작업 순서

1. 작업 시작 직전 GitHub에서 대상 브랜치 HEAD와 working tree/미커밋 변경을 다시 확인한다. 이 문서의 커밋 SHA를 현재 HEAD라고 가정하지 않는다.
2. 통합 브랜치(eb18d84 이후)에 포함된 Step 5의 실제 파일·migration·테스트를 기준으로 Step 6 선행 조건을 검토한다. Step 5를 재구현하지 않는다.
3. Q-011, Q-037, Q-038 등 결제·운영에 영향을 주는 미결정을 정본에서 확인하고, 사용자 결정이 필요한 항목만 질문한다. 권장안을 확정 정책처럼 쓰지 않는다.
4. Step 6 작업 브랜치의 분기 기준은 **미확정**이다. Step 5가 통합 브랜치에 병합되었으므로 현재 통합 브랜치를 기준으로 분기하는 방안을 포함해 검토가 필요하며, 사용자 결정 전에는 분기 기준을 확정하지 않는다.
5. 구현 전 영향 파일·DB migration·잠금/동시성 영향·테스트 계획을 제시하고, 승인된 범위만 구현한다.
6. 테스트·리뷰·문서 갱신 후 변경 파일, 실행 명령과 결과, 미실행 검증, 남은 위험을 보고한다.

## 4. 변경 금지 / 주의

- Step 5를 새로 구현하거나 별도 구현으로 대체하지 않는다.
- 사용자 승인 없이 정책을 확정하거나 DB/API 계약을 바꾸지 않는다.
- 사용자 승인 없이 main 병합, 다른 브랜치 병합, rebase, force push를 하지 않는다.
- 프론트 UI를 백엔드 구현에 맞춘다는 이유로 임의 변경하지 않는다.
- 실제 테스트를 실행하지 않고 통과했다고 보고하지 않는다.
- Neon/Vercel/Toss/NICE 실환경 검증을 문서상 테스트 결과만으로 완료 처리하지 않는다.
- Q-036의 도메인 분리 SHA-256 결정을 오래된 HMAC 문구로 되돌리지 않는다.
- 결제 UNKNOWN에서 좌석 보호를 해제하거나 재결제를 허용하지 않는다.

## 5. 상태 변경 시 기록 규칙

작업 종료 시 CURRENT_STATE.md와 이 문서를 필요한 범위에서 갱신한다.

- 브랜치명과 전체 HEAD SHA
- 완료된 Step 및 코드/테스트 근거
- 통합 여부와 미통합 커밋
- 확정 정책과 미결정 사항
- 다음 작업과 차단 요인
- 미실행 테스트·실환경 검증

이 문서는 상세 정책을 복사하는 곳이 아니다. 세부 근거는 기존 정본 문서에 남긴다.

### 2026-12-04 KST — STEP 2

지정 격리 Neon DB에서 역할별 접속과 DB 권한을 검증했다. 후보 branch 전용 Preview 값과 DB 가드를 준비했으며, Git 자동 배포를 끈 상태에서 CI로 검증한다. 실제 마이그레이션, Sheets 및 보호 Preview의 실행 증거와 비밀 주입 상태는 [F 정본](tracks/F_PROTECTED_REHEARSAL.md)의 STEP 2 절을 따른다.

### 2026-12-05 KST — Batch A

로컬 앱 보안 키를 계정 암호화로 생성하고 mock 런타임의 시작·health·bootstrap 및 지정 Neon의 기초 쿼리 시간을 측정했다. 실제 배포, 마이그레이션 및 외부 연동에 필요한 입력 위치는 [F 정본](tracks/F_PROTECTED_REHEARSAL.md)의 Batch A 절에 기록했다.
