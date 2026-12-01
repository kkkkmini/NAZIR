# NAZIR — Step 6 결제 최종 인수인계 (이 세션 구현분, 통합 관리 검토용)

> 기준일 2026-12-01. 작성: Step 6 Claude 세션(로컬 `claude/nazir-integration`). 정책 정본은 DECISIONS·API_SPEC·DATABASE·TEST_PLAN이며 이 문서는 통합 판단용 요약이다. **이 세션은 push·merge·rebase·force push를 하지 않았다.**

## 0. 통합 전에 먼저 볼 것 — Step 6 구현이 두 갈래로 존재한다 (2026-12-01 확인)

| | 이 세션(로컬, push 안 됨) | 원격 `origin/claude/nazir-integration` (`cc21fa8`) |
|---|---|---|
| 출발점 | `555f8de`(Step 6 기초 계층) → 통합 브랜치 `5981256`에 병합 `d95c850` | 같은 `555f8de`에서 `claude/nazir-step6-payments` Unit 4~7 → PR #3(`290b23d`)로 통합, 이후 Step 7·8·9 병합(합계 74커밋 앞섬) |
| 공통 조상 | `555f8de` | 〃 |
| 같은 이름 파일 | `recovery.ts`, `return-route.ts`, `start-payment.ts`, `providers/*`, `state-machine.ts`, `records.ts`, `tx-common.ts`, Route 3개, `runtime-config.ts`, `schema.prisma`, migration `20261130…`, 정본 문서 전부, **이 파일(`docs/STEP6_HANDOFF.md`)** | 〃 — 내용이 서로 다름 |

**정책·계약이 서로 다른 지점(예):** 결제 시작 최소 잔여 점유(이 세션 90초 = A-058 ① 사용자 확정 / 원격 문서 60초), 복귀 경로(`/payments/return/{toss|mock}/…` vs `/api/v1/payments/return/toss/…`), 실패 복귀(쿠키·`rn` 일치 시 READY 취소 vs 쓰기 없음), Recovery 경로(`/internal/jobs/payment-recovery` vs `/internal/jobs/recover-payments`), 환경변수 이름(`PAYMENT_METHODS_ENABLED`·`TOSS_VARIANT_KEY_CARD|EASY_PAY` vs `NAZIR_PAYMENT_METHODS`·`TOSS_VARIANT_KEY`), 복귀 nonce·Tx1 전 PG 조회·만료 증거·카카오페이(이 세션에만 있음, 원격 Q-017은 "미결정").
→ **두 구현 중 무엇을 기준으로 할지, 또는 어떻게 합칠지는 통합 관리 세션과 사용자가 결정한다.** 이 세션의 Sandbox 실측(§3)과 2026-12-01 사용자 결정(§2)은 어느 쪽을 택해도 반영해야 할 사실·정책이다. 이 세션은 원격 변경을 받아오거나 덮어쓰지 않았다.

## 0.1 보존 위치

- GitHub 브랜치 **`claude/nazir-step6-sandbox-final`** — 이 세션의 로컬 `claude/nazir-integration`을 그대로 올린 보존용 브랜치(2026-12-01). 기존 원격 브랜치는 수정하지 않았다. 통합은 Track F가 원격 integration을 기반으로 이 브랜치에서 **선별 반영**한다(사용자 결정 2026-12-01).
- 올리지 않은 것: `vercel.json`(추적 제외 유지), `.sbx-state/`(Sandbox 임시 데이터, git 제외), 환경변수·키.

## 0.2 전체 구현 범위 (이 세션)

| 영역 | 파일 | 요점 |
|---|---|---|
| Toss adapter·키 | `providers/toss.ts`, `providers/toss-mapping.ts`, `config/runtime-config.ts` | 결제창형 gck/gsk만, Basic 인증, timeout(confirm 60 s / 조회 10 s), 응답 정규화(REPORTED에 금액·통화·MID), `EXPIRED_PAYMENT` → `expired` |
| 결제수단·스냅샷 | `method-config.ts`, `policy-snapshot.ts`, migration `20261201120000_payment_method_policy_snapshot` | 단일 설정 모듈, 카드·카카오페이·토스페이·네이버페이, A-030 시작 시점 스냅샷(불변) |
| 결제 시작 | `start-payment.ts`, `start-route.ts`, Route `orders/[orderId]/payments`, `payment-methods` | 90 s, 멱등, 192-bit ref, `rn` nonce, rate limit |
| 복귀·승인 | `return-flow.ts`, `return-route.ts`, `expiry-evidence.ts`, Route `payments/return/[provider]/{success,fail}` | 바인딩·nonce·Tx1 전 PG 조회 → Tx1 → confirm(고정 키) → Tx2 / 거절 / 만료 증거 / CONFIRMING |
| 상태 조회 | `status.ts`, `status-route.ts` | BOOKING/LOOKUP 세션 주체만 |
| Recovery | `recovery.ts`, `recovery-route.ts`, Route `internal/jobs/payment-recovery` | 한 건씩 임대·fencing, PG 상태별 재전송/probe, 간격·경보 |
| 거래 대사 | `reconciliation/*`, `docs/drafts/payment_reconciliation.migration.sql` | 기록 전용 모듈(Route 없음) |
| 웹훅 대안 | `webhook-config.ts` | 설정·서명 검증 모듈(미연결) |
| Mock·Sandbox | `mock-checkout.ts`, Route `mock/payments/checkout`, `docs/sandbox/toss-sandbox.html`, `scripts/sandbox/toss-sbx.ts` | local/test 결제창, 실측 도구 |
| 기초 계층(공유) | `state-machine.ts`, `tx1.ts`, `tx2-*.ts`, `tx3.ts`, `tx-failure.ts`, `records.ts` | `555f8de`까지 원격과 공유, 이후 이 세션 수정(`PAYMENT_UNKNOWN_PROLONGED` 등) |

## 1. 커밋 범위 (로컬, `5981256..HEAD`)

공유 기초 계층 `1bb398a`…`555f8de`(원격에도 있음) 위에 이 세션의 커밋:

| 커밋 | 내용 |
|---|---|
| `d95c850` | merge: Step 6 기초 계층(`555f8de`)을 통합 브랜치에 병합 |
| `2cec86e` `1a30e74` `6b9c8c0` | 1차-A: Toss HTTP adapter·결제창형 키·결제수단 설정·A-030 시작 시점 스냅샷(migration `20261201…`)·결제 시작 API·90초 |
| `22f3167` `98e5f18` | 1차-B: success/fail 복귀 Route·Tx1→confirm→Tx2·결제 상태 API |
| `3ac1f91` | Recovery Worker·Mock 결제창·결제 시작 rate limit |
| `3cb47d2` | 거래 대사 모듈(초안 테이블)·웹훅 운영 설정 모듈 |
| `5d61fc0` | 문서 |
| `5a56584` | 복귀 nonce `rn`·Recovery 임대 fencing·Q-003 간격 |
| `4df87ac` `caceeba` `71efd45` `af5dcde` | Sandbox 실험 키트(페이지·스크립트)·NOT_FOUND 재전송 보류·실측 #1 기록·결과 가림 |
| `2853c34` | Sandbox 실측 #2~#4 기록 |
| `65886ca` | 카카오페이 지원·Tx1 전 PG 조회·만료 증거·Q-003 확정 동작 |
| (이 문서 커밋) | 정본 문서 갱신·최종 인수인계 |

HEAD는 `git log -1`로 확인. 테스트(2026-12-01): unit 967 passed, DB 916 passed, `next build` 성공.

## 2. 확정 정책 변경 (사용자 결정)

| 결정 | 내용 | 반영 |
|---|---|---|
| D-011 / Q-017 (2026-12-01) | 1차 결제수단 = 카드·**카카오페이**·토스페이·네이버페이. 다른 수단 추가 없음. 카카오페이는 **지원 코드만**, 계약·실측 전 운영 비활성 | `EASY_PAY_PROVIDERS`·스냅샷 검증·승인 허용 목록. 기존 스냅샷 불변 |
| 복귀 nonce (2026-12-01) | Sandbox에서 `rn` 정확히 보존 → Preview에서 `PAYMENT_RETURN_NONCE_REQUIRED=true`, 실제 모바일·간편결제 앱 복귀 검증 후 Production도 `true`. 누락·불일치로 상태 변경 금지 | 구현 완료(설정 대기) |
| Tx1 전 PG 조회 (2026-12-01) | 승인 전 조회 가능 확인 → `paymentKey` 조회로 주문번호·금액·KRW·MID 대조 후에만 Tx1 | 구현 |
| Q-003 (2026-12-01) | 고정 키 유지, **NOT_FOUND 재전송 금지 확정**, 재전송/만료 probe는 PG 보고 상태로만, 조회 실패·timeout·불명확·경과 시간 → 보내지 않음/실패 아님, 간격·임대 유지 | 구현 |
| Q-005 만료 증거 (2026-12-01) | 같은 시도의 `EXPIRED_PAYMENT` + 같은 키·주문번호·금액·MID의 `ABORTED`/`EXPIRED` 조회 → 확정 실패, Step 5 좌석 규칙. 조건 불명확 → UNKNOWN·검토 | 구현 |
| 결제 시작 제한 (2026-11-30) | 주문당 10분 6회, 세션당 30분 12회 유지(환경변수로 조정) | 구현 |
| `PAYMENT_UNKNOWN_PROLONGED` (2026-11-30) | 30분 CRITICAL 유지 | 구현 |

## 3. Sandbox 실측 결과 (2026-12-01, 토스 문서용 공개 테스트 키, 1,000원, 실제 출금 없음)

| 항목 | 결과 |
|---|---|
| 승인 응답(SBX-01) | 200 `DONE`, NAZIR 매핑 누락 없음, 카드사 `TOSSBANK` |
| 테스트 MID(SBX-14) | 문서용 상점 `tgen_docs` (상점 테스트 키 MID는 별도) |
| 같은 키 재전송·동시 2회(승인 후, SBX-03/04) | 첫 응답 그대로, 중복 승인 없음, 409 없음 |
| 다른 키 | 400 `ALREADY_PROCESSED_PAYMENT` |
| 승인 전 조회(SBX-06) | 200 `IN_PROGRESS`(금액·통화·MID·orderId 포함) |
| 인증 10분 30초 후(SBX-07) | 조회는 여전히 `IN_PROGRESS`, confirm → 400 `EXPIRED_PAYMENT`, 이후 조회 `ABORTED` |
| 복귀 `rn`(SBX-10) | 2회 모두 생성값과 정확히 일치 |
| 결제창 닫기(PC·개발자도구 모바일) | SDK `cancel` 이벤트만, failUrl 리다이렉트 없음 |
| 거래 조회(SBX-13) | 문서용 키는 항상 `[]`(문서용 상점 거래는 나오지 않음) |
| 오류 재현(`TossPayments-Test-Code`) | 거절·5xx·처리됨 코드 매핑 확인 |

상세: TEST_PLAN §7.12~§7.14, PROVIDERS §1.12. 실험 도구: `docs/sandbox/toss-sandbox.html`, `scripts/sandbox/toss-sbx.ts`.

## 4. 미검증 (통합·Preview 단계로 이관, 2026-12-01 사용자 결정)

- 실제 휴대폰 success/fail 복귀(failUrl 파라미터 SBX-12 포함)와 간편결제 앱 복귀 → `rn` 필수화 최종 확인
- 체험 상점(상점 테스트 키) 결제: 키 형식(`^(test|live)_g(c|s)k_[A-Za-z0-9]+$`)이 상점 키와 맞는지, 앱 환경변수 경로 인증
- 토스페이·네이버페이 실결제 응답, 계약 후 카카오페이
- 거래 조회 API의 실제 거래 객체(대사 모듈 입력 형식, KST 해석)
- 커스텀 결제 UI(유형별 variantKey) 제한
- 운영 상점 키, E-012 웹훅 서명
- 인증 9~10분 사이 재전송 결과, 승인 전 같은 키 동시 confirm

## 5. 거래 대사 Migration 초안

`docs/drafts/payment_reconciliation.migration.sql` — `payment_reconciliation_state`(checkpoint·진행 cursor·임대), `payment_reconciliation_findings`(dedupe 고유, 유형 CHECK 8종, OPEN/RESOLVED, payments·orders FK). Prisma migration·schema.prisma **미반영**, 테스트 자체 격리 DB에서만 적용 검증(RCN-DB-01/02). 모듈: `src/server/payments/reconciliation/`(Route·일정 없음, 기록만 — 판매·티켓·실패·환불 없음).

## 6. 웹훅 비의존 운영 설정과 남은 연결 작업

- 모듈 `src/server/payments/webhook-config.ts`: `PAYMENT_WEBHOOK_ENABLED`(기본 false = 웹훅으로 상태 변경 불가), 활성 시 `TOSS_SECURITY_KEY`·`TOSS_SECURITY_KEY_MID`(∈ `TOSS_EXPECTED_MIDS`) 필수·서명(복수·5분)·조회 교차 검증, 비활성 staging/production은 `PAYMENT_RECOVERY_SCHEDULED`·`PAYMENT_RECONCILIATION_SCHEDULED` 선언 필수. 웹훅 Route 없음.
- **남은 연결:** ① 기동 검사(`instrumentation-node.ts`·`check:config`)에 연결하고 production `TOSS_SECURITY_KEY` 필수 조건을 "웹훅 활성 시 필수"로 바꾸는 것 — 공통 운영 설정 변경이라 조율 대상, 현재 기존 조건 유지 ② 대사 테이블 채택 + 대사 Route·일정 ③ Recovery·대사 실패 경보 수신 경로(현재 `[ALERT]` 로그) ④ E-012 해결 시 웹훅 Route.

## 7. 환경변수 (이 세션 구현 기준)

`PAYMENT_PROVIDER`, `TOSS_CLIENT_KEY`(gck)·`TOSS_SECRET_KEY`(gsk), `TOSS_EXPECTED_MIDS`, `TOSS_SECURITY_KEY`(production — 기존 조건), `PAYMENT_METHODS_ENABLED`, `PAYMENT_CARD_COMPANIES`, `PAYMENT_EASY_PAY_PROVIDERS`(`KAKAOPAY`는 계약·실측 후), `TOSS_VARIANT_KEY_CARD`, `TOSS_VARIANT_KEY_EASY_PAY`(계약 전 `DEFAULT`), `PAYMENT_RETURN_NONCE_REQUIRED`, `NAZIR_RATE_LIMIT_POLICIES`(`payment.start.order`, `payment.start.session`), `CRON_SECRET`, (미연결) `PAYMENT_WEBHOOK_ENABLED`·`TOSS_SECURITY_KEY_MID`·`PAYMENT_RECOVERY_SCHEDULED`·`PAYMENT_RECONCILIATION_SCHEDULED`. **원격 구현과 이름이 다르다(§0).**

## 8. 프론트엔드 연결 계약

API_SPEC §4.6.1(이 세션 기준): variantKey 문자열 → SDK `{ paymentMethod, agreement: "AGREEMENT" }`, `paymentRequest` 보조 검사, Mock 결제창 form(`orderId`, `successUrl`, `failUrl`, `outcome`), 결과 페이지 `/booking/orders/{orderId}/result?paymentId=` + 상태 API polling, `/booking?paymentReturn=invalid`. `easyPayProviders`에 `KAKAOPAY`가 올 수 있다(설정 시).

## 9. 통합 및 Preview 배포 필수 조건

1. **§0 두 Step 6 구현의 기준 결정**과 정본 문서(API_SPEC·DECISIONS·TEST_PLAN·DATABASE·STEP6_HANDOFF) 일원화 — 통합 관리 세션.
2. 선택한 쪽에 §2 사용자 결정과 §3 실측 사실 반영(원격 구현을 택하면 90초·nonce·Tx1 전 조회·만료 증거·카카오페이·NOT_FOUND 금지를 재구현해야 함).
3. migration 적용 순서 확정(`20261130…`·`20261201…` + 원격 migration들) 후 Preview 적용, `prisma db:drift`.
4. Preview 환경변수: 상점 테스트 키, `TOSS_EXPECTED_MIDS`, 결제수단(`DEFAULT` variantKey), `PAYMENT_RETURN_NONCE_REQUIRED=true`, `CRON_SECRET`.
5. Recovery 일정(Vercel Pro 1분 또는 대체 스케줄러)과 경보 수신 경로. `vercel.json`은 추적 제외 유지 중.
6. Preview에서 §4 항목 검증(휴대폰·간편결제·거래 조회).
7. Production 전: E-012 결론 또는 웹훅 비의존 운영 설정 연결(§6 ①), 운영 키, 계약 후 카카오페이 활성화.

## 10. 변경된 API 계약 (이 세션 기준, API_SPEC §4.6~§4.8)

| API | 내용 |
|---|---|
| `GET /api/v1/payment-methods` | 활성 수단만(`easyPayProviders`에 `KAKAOPAY` 가능) |
| `POST /api/v1/orders/{orderId}/payments` | 본문 `{methodType}`, 90 s, 멱등, 429 `RATE_LIMITED`, `checkout.variantKey` 문자열, `successUrl`/`failUrl`에 `?rn=` |
| `GET/POST /payments/return/{toss|mock}/{success|fail}` | 303 → `/booking/orders/{orderId}/result?paymentId=` 또는 `/booking?paymentReturn=invalid` |
| `GET /api/v1/orders/{orderId}/payments/{paymentId}` | 주문 주체 세션만(주문 접근 세션 미수용) |
| `POST /api/v1/mock/payments/checkout` | local/test + Mock만 |
| `GET /api/v1/internal/jobs/payment-recovery` | `CRON_SECRET`, 요약에 `expiryProbes` |

## 11. Step 7~9 의존성·충돌 가능성

- **Step 7(주문 조회·접근):** 결제 상태 API의 접근 판정을 Step 7 공용 주문 접근 모듈로 교체해야 함(원격 구현은 이미 `payment-status.ts`에서 이를 전제). Tx2 티켓 발급과 Step 7 티켓 projection 정합.
- **Step 8(관리자·환불):** `PAYMENT_UNKNOWN_PROLONGED`·`EXCESS_PAYMENT`·`DISALLOWED_METHOD` 등 review case 소비, 대사 finding(`EXTERNAL_CANCEL`·`REFUND_MISMATCH`) 처리 화면, `refunded_amount`는 이 세션이 쓰지 않음. 원격 `cc21fa8`의 excess-only settlement·환불 실행 기록과 결제 상태 전이 정합 확인.
- **Step 9(Outbox·Sheets):** Tx2가 쓰는 `ORDER_PAID`·`ORDER_REVIEW_REQUIRED`·`ORDER_PAYMENT_EXCESS` 이벤트 형식이 원격 outbox worker(`58e082d` 등)와 일치하는지.
- **충돌 파일:** §0 표 + `src/server/rate-limit/policies.ts`(결제 시작 정책 2개 — 원격 `7d83a34` booking abuse limits와 충돌 가능), `src/server/db/constants.ts`, `prisma/schema.prisma`, `tests/contract/schema/manifest.ts`, `.env.example`, 정본 문서 전부.

## 12. 실제 실행한 테스트 (2026-12-01, 이 세션 로컬)

- `npx vitest run`(unit): 39 files, **967 passed**.
- `npx vitest run --config vitest.db.config.ts`(실제 PostgreSQL, 테스트별 격리 DB): 40 files, **916 passed**.
- `npx tsc --noEmit`, `npx eslint src tests scripts`(경고 1 — 기존 `catalog.test.ts`), `npm run build` 성공.
- Sandbox(토스 문서용 테스트 키) 실측 #1~#4(§3).
- GitHub Actions: 보존 브랜치 push 후 결과는 최종 보고 시점 기준(아래 §13).

## 13. 미완료·출시 차단 요소

1. §0 두 구현의 통합 기준 결정·선별 반영(Track F).
2. 토스 전자결제 계약 → 상점 테스트 키·운영 키·카카오페이.
3. Preview 검증: 실제 휴대폰·간편결제 앱 복귀, `rn` 필수화, 거래 조회 실데이터, 상점 키 형식.
4. Recovery·대사 실행 일정(Vercel Pro 또는 대체)·경보 수신, 대사 테이블 채택.
5. E-012 결론 또는 웹훅 비의존 운영 설정의 기동 검사 연결(production `TOSS_SECURITY_KEY` 조건 변경 — 조율).
6. 커스텀 결제 UI(유형별 variantKey) 제한 검증.
7. 프론트엔드 SDK 연결(API_SPEC §4.6.1).
