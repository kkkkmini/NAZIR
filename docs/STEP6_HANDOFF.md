# NAZIR — Step 6 결제 통합 인수인계 (통합 관리 검토용)

> 기준일 2026-11-30. 작성: Step 6 Claude 세션. 이 문서는 통합 판단용 요약이며, 정책 정본은 DECISIONS·API_SPEC·DATABASE·TEST_PLAN이다.

## 1. 브랜치·커밋 범위

- 작업 위치: **로컬** `claude/nazir-integration` (push 안 함 — 사용자 조율 대상).
- 기준: `5981256`(origin/claude/nazir-integration, 2026-11-29 기준점). 이후 로컬 커밋 **22개** — Step 6 기초 계층 병합 `d95c850`(브랜치 `claude/nazir-step6-payments` `555f8de`까지) + 그 위 Step 6 커밋 13개. HEAD는 `git log -1`로 확인(이 문서 커밋 직전 HEAD `5a56584`).
- **분기 처리 원칙(2026-11-30 사용자 지시):** 이 세션은 merge·rebase·force push를 하지 않는다. 아래 분기는 통합 관리 세션이 조율한다.
- **주의(2026-11-30 확인):** origin/claude/nazir-integration이 `dc743bf`로 전진(문서 2커밋: `ebb4512`, `dc743bf`). 로컬 브랜치와 **분기**되어 있고, 두 쪽 모두 `docs/project/CURRENT_STATE.md`·`docs/project/HANDOFF.md`를 수정했다 → 통합 시 이 두 파일 충돌 예상. 이 세션은 병합하지 않았다(금지).
- 원격 HANDOFF의 Step 6 브랜치 표기(`claude/nazir-step6-payments` `f2105eb`)와 실제 작업 위치(로컬 통합 브랜치)가 다르다. 사용자 지시(2026-11-29: Step 6 기초 계층을 통합 브랜치에 병합 후 그 위에서 개발)에 따른 것.

| 커밋 | 내용 |
|---|---|
| `2cec86e` `1a30e74` `6b9c8c0` | 1차-A: Toss HTTP adapter·키 형식(gck/gsk)·결제수단 설정·시작 시점 스냅샷·결제 시작 API |
| `22f3167` `98e5f18` | 1차-B: success/fail 복귀 Route·confirm 연결·결제 상태 API |
| `3ac1f91` | Recovery Worker·Mock 결제창·결제 시작 rate limit·실패 복귀 쿠키 조건 |
| `3cb47d2` | 거래 대사 독립 모듈·초안 테이블·웹훅 운영 설정 모듈 |
| `5d61fc0` | 문서(Sandbox 1차 실측 포함) |
| `5a56584` | 복귀 nonce `rn`·Recovery 임대/fencing·재전송 조건·Q-003 간격 |
| (이 문서 커밋) | Sandbox 실험 페이지·스크립트, 통합 인수인계 |

## 2. 변경된 API 계약 (API_SPEC §4.6~§4.8)

| API | 상태 |
|---|---|
| `GET /api/v1/payment-methods` | 신규. 활성 수단만 |
| `POST /api/v1/orders/{orderId}/payments` | 신규. 본문 `{methodType}`, 90초 조건, 멱등, rate limit 429 `RATE_LIMITED`, 응답 `checkout`(variantKey **문자열**, `successUrl`/`failUrl`에 `?rn=`) |
| `GET/POST /payments/return/{toss\|mock}/{success\|fail}` | 신규. 303 → `/booking/orders/{orderId}/result?paymentId=` 또는 `/booking?paymentReturn=invalid` |
| `GET /api/v1/orders/{orderId}/payments/{paymentId}` | 신규. BOOKING/LOOKUP 세션(주문 주체)만. **주문 접근 세션(Step 7 `__Host-nz_oa_*`)은 미수용 — Step 7 통합 시 접근 판정 공유 필요** |
| `POST /api/v1/mock/payments/checkout` | 신규, local/test + Mock 전용(그 외 404) |
| `GET /api/v1/internal/jobs/payment-recovery` | 신규, `CRON_SECRET` |
| 오류 코드 | 추가 없음(기존 `RATE_LIMITED`·`HOLD_TIME_INSUFFICIENT`·`PAYMENT_METHOD_UNAVAILABLE` 등 사용) |

## 3. 환경변수

| 변수 | 필수 | 비고 |
|---|---|---|
| `PAYMENT_PROVIDER` | 기존 | `toss`면 아래 Toss 변수 |
| `TOSS_CLIENT_KEY` / `TOSS_SECRET_KEY` | toss | **`test_gck_`/`test_gsk_`(결제창형)만 허용**, `ck`/`sk` 거부. 형식 `^(test\|live)_g(c\|s)k_[A-Za-z0-9]+$` — 문서용 키(`_docs_`)는 거부됨 |
| `TOSS_EXPECTED_MIDS` | staging/production + toss | 승인 응답 `mId` 허용 목록(H2) |
| `TOSS_SECURITY_KEY` | production + toss | **기존 기동 조건 유지**(E-012 미해결) |
| `PAYMENT_METHODS_ENABLED`, `PAYMENT_CARD_COMPANIES`, `PAYMENT_EASY_PAY_PROVIDERS`, `TOSS_VARIANT_KEY_CARD`, `TOSS_VARIANT_KEY_EASY_PAY` | 수단 노출 시 | 형식 오류 = 기동 거부, 누락 = 해당 수단 비노출. 계약 전 Sandbox는 variantKey `DEFAULT` |
| `PAYMENT_RETURN_NONCE_REQUIRED` | 선택 | `true`/`false`(기본 false). SBX-10에서 `rn` 보존 확인 후 `true` 권장. 잘못된 값 = 복귀 요청 fail-closed |
| `NAZIR_RATE_LIMIT_POLICIES` | 선택 | `payment.start.order=6/600`, `payment.start.session=12/1800`(사용자 유지 결정 2026-11-30) 재정의 |
| `CRON_SECRET` | staging/production | 기존(≥32자). Recovery 작업도 사용 |
| (제안·미연결) `PAYMENT_WEBHOOK_ENABLED`, `TOSS_SECURITY_KEY_MID`, `PAYMENT_RECOVERY_SCHEDULED`, `PAYMENT_RECONCILIATION_SCHEDULED` | — | `src/server/payments/webhook-config.ts`. 기동 검사에 **연결 안 함** — production 기동 조건 변경은 조율 대상 |

## 4. Migration

| 이름 | 상태 |
|---|---|
| `20261130120000_approval_evidence_incomplete_case` | 저장소 포함, **Preview/Production 미적용** |
| `20261201120000_payment_method_policy_snapshot` | 저장소 포함, **미적용**(JSONB 컬럼·CHECK·불변 트리거) |
| 거래 대사 테이블 | **초안만**: `docs/drafts/payment_reconciliation.migration.sql`(`payment_reconciliation_state`, `payment_reconciliation_findings`). Prisma migration·schema.prisma 미반영. 테스트 자체 격리 DB에서만 적용 검증 |

`prisma db:drift` 미실행. 공유 DB 변경 없음.

## 5. 작업 실행 일정 (미등록)

| 작업 | 경로 | 권장 일정 | 상태 |
|---|---|---|---|
| 점유 만료(Step 5) | `/api/v1/internal/jobs/expire-orders` | 1분(A-057) | `vercel.json` 추적 제외 유지 |
| 결제 Recovery | `/api/v1/internal/jobs/payment-recovery` | 1분(A-057과 같은 조건 — Pro 전환 후) | 미등록 |
| 거래 대사 | Route 없음(모듈만) | 15분~1시간 권장(초안) | 테이블 채택 후 Route·일정 추가 |

웹훅 비활성 운영(E-012 대안)에서는 Recovery·대사 일정과 실패 경보가 **필수** 전제다.

## 6. Step 7~9와 충돌 가능성이 있는 파일

- 공통 정본: `docs/API_SPEC.md`(§4.6~4.8), `docs/DECISIONS.md`(A-057·A-058·Q-003·Q-005·Q-011·E-012), `docs/TEST_PLAN.md`(§7.x), `docs/DATABASE.md`, `docs/ARCHITECTURE.md`, `docs/IMPLEMENTATION_PLAN.md`, `docs/project/CURRENT_STATE.md`·`HANDOFF.md`(**원격과 이미 분기**), `docs/CLAUDE_HANDOFF.md`, `docs/PROVIDERS.md`, `.env.example`.
- 스키마: `prisma/schema.prisma`(payments `methodPolicySnapshot`), migrations 2개, `tests/contract/schema/manifest.ts`.
- 공통 코드: `src/server/rate-limit/policies.ts`(정책 2개 추가 — Step 8/9가 정책을 추가하면 충돌), `src/server/config/runtime-config.ts`, `src/instrumentation-node.ts`, `scripts/check-config.ts`, `src/server/jobs/cron-auth.ts`, `src/server/db/constants.ts`, `src/server/payments/state-machine.ts`(`ReviewCaseType`에 `PAYMENT_UNKNOWN_PROLONGED` 추가 — Step 8 관리자 review 처리와 공유).
- Step 7: 결제 상태 API의 "주문 접근" 판정(§2 표), 결과 페이지 `src/app/booking/orders/[orderId]/result/page.tsx`(프론트 세션), 티켓 projection과 Tx2 티켓 발급.
- Step 8: `refunded_amount`·환불은 건드리지 않음. 대사 finding(`EXTERNAL_CANCEL`·`REFUND_MISMATCH`)은 기록만 → Step 8 운영 화면에서 소비 필요.
- Step 9: Tx2가 쓰는 outbox 이벤트 `ORDER_PAID`·`ORDER_REVIEW_REQUIRED`·`ORDER_PAYMENT_EXCESS`(Step 5의 `ORDER_EXPIRED` 등과 같은 테이블). Worker/Outbox 구조는 변경하지 않음.

## 7. 프론트엔드 연결 계약

API_SPEC **§4.6.1**이 정본: variantKey 문자열 → SDK 객체 변환, `paymentRequest` 보조 검사, Mock 결제창 form(`orderId`, `successUrl`, `failUrl`, `outcome`), 결과 페이지 `?paymentId=` + 상태 API polling, `/booking?paymentReturn=invalid` 안내. 화면 구현은 프론트엔드 세션.

## 8. 미해결 (E-012·Sandbox)

- **E-012 미해결:** 결제창형 MID 웹훅 서명 키. 웹훅 수신 Route 없음. 비의존 운영 대안(Recovery + 대사 + 설정 모듈)은 구현됐으나 기동 검사 미연결.
- **Sandbox 실측 완료:** 오류 응답 형식·매핑(문서용 키), 거래 조회 API gsk 호출 가능, 결제창 렌더링(문서용 클라이언트 키, 테스트 배너 확인).
- **Sandbox 실측 #1(2026-12-01, TEST_PLAN §7.13):** `rn` 보존 ✔(→ `PAYMENT_RETURN_NONCE_REQUIRED=true` 제안 가능), 승인 응답 매핑 ✔, 승인 후 같은 키 재전송·동시 재전송 = 첫 응답 ✔, 다른 키 = `ALREADY_PROCESSED_PAYMENT`, 문서용 `mId`=`tgen_docs`, 문서용 키는 거래 조회 `[]`.
- **Sandbox 실측 #2~#4(2026-12-01):** 승인 전 조회 = 200 `IN_PROGRESS`(조회 가능), 인증 10분 후에도 조회는 `IN_PROGRESS`, 그때 confirm = 400 `EXPIRED_PAYMENT`, 이후 조회 = `ABORTED`. PC·모바일 화면 모두 결제창 닫기는 `cancel` 이벤트만(failUrl 미발생). **정책 제안 대기:** (a) `RESEND_ON_NOT_FOUND`는 false 유지(승인 전 결제는 NOT_FOUND가 아니라 `IN_PROGRESS`로 보이므로 NOT_FOUND 재전송의 이점 없음), (b) `EXPIRED_PAYMENT` confirm 응답 + 이후 `ABORTED` 조회를 실패 증거로 쓸지(Q-005), (c) `PAYMENT_RETURN_NONCE_REQUIRED=true`.
- **Sandbox 미검증(사용자 테스트 결제 필요, §9):** SBX-01 승인 응답·`mId`(SBX-14), SBX-03/04 같은 키 재전송, SBX-06 IN_PROGRESS 조회, SBX-07 EXPIRED, SBX-10 `rn` 보존, SBX-12 fail 파라미터, SBX-13 거래 객체 형식. 결과에 따라 Q-003 9분 재전송·**`NOT_FOUND` 재전송(현재 하지 않음, `RESEND_ON_NOT_FOUND = false`)**·`PAYMENT_RETURN_NONCE_REQUIRED`·Tx1 전 조회 검증 확정.
- **상점 키 미검증:** 상점 테스트 키 형식이 NAZIR 키 검사와 맞는지, 앱 환경변수 경로의 실제 인증 — Preview 환경변수 방식으로 Step 7~9 통합 뒤 검증(사용자 결정 2026-11-30).
- **잔여 위험:** 쿠키·`rn` 없이 merchant ref(192bit)와 위조 paymentKey로 success 요청 시 시도가 CONFIRMING→UNKNOWN으로 묶임(판매·실패 없음, 30분 경보). `rn` 필수화(SBX-10 후)로 해소 예정. Vercel 요청 로그에는 복귀 URL query(paymentKey·orderId·`rn`)가 남을 수 있다(앱 로그에는 남기지 않음).

## 9. 사용자 테스트 결제 절차 (문서용 테스트 키)

실험 페이지 `docs/sandbox/toss-sandbox.html`, 자동 실험 `scripts/sandbox/toss-sbx.ts record|resume`(TEST_PLAN §7.13 — 인증 2회 + 카드 입력 없는 2회). 페이지는 승인하지 않고 시크릿 키를 갖지 않으며 실험 필드만 표시한다. 만료 실험 상태는 `.sbx-state/`(git 제외)에 남는다.

## 10. Preview 배포 전 필수 조건

1. Step 7~9 통합 순서 결정 및 이 브랜치의 push·PR(사용자 조율).
2. migration 2개 Preview 적용 + `prisma db:drift`.
3. Preview 환경변수: `PAYMENT_PROVIDER=toss`, 상점 테스트 키(gck/gsk), `TOSS_EXPECTED_MIDS`(SBX-14 결과), 결제수단 5개(`DEFAULT` variantKey), `CRON_SECRET`.
4. `TOSS_SECURITY_KEY` production 조건은 Preview(staging)에는 해당 없음 — production 전 E-012 결론 필요.
5. Recovery 일정(Pro 전환 또는 대체 스케줄러)과 경보 수신 경로.
6. 프론트엔드 SDK 연결(§7) 완료.
