# NAZIR — SYSTEM ARCHITECTURE

> 문서 버전: 1.2 · 기준일: 2026-11-15 · 개발 전달 기준안
> 관련 문서: `DATABASE.md`, `API_SPEC.md`, `DECISIONS.md`, `PROVIDERS.md`, `IMPLEMENTATION_PLAN.md`, `TEST_PLAN.md`
> 이전 버전 원문: `docs/archive/v1.0/ARCHITECTURE`, `docs/archive/v1.1/ARCHITECTURE.md`

표기: **[확정]** 사용자 확정 정책 · **[채택]** 설계 채택안(승인 대기) · **[권장]** 미결정 기본값 · **[외부 확인]**

## 1. 목표와 품질 속성

NAZIR은 뮤지컬/연극 예매 웹사이트다. 초기에는 제한된 공연·회차를 안정적으로 판매한다.

핵심 품질 속성: 좌석 중복 판매 방지, 동일인 구매 한도 보장, PG 서버 검증, 결제 중 좌석 보호, 이력 추적, 외부 장애 격리, 빠른 MVP, QR 확장성.

## 2. 기술 결정

| 영역 | 기술/방향 | 상태 |
|---|---|---|
| Web/API | Next.js + TypeScript + React | 채택 |
| DB | PostgreSQL(15 이상 권장 — `NULLS NOT DISTINCT`) | 채택, 상품 미선정 |
| ORM | Prisma(일반 CRUD, 기본 관계) | 채택 |
| 고급 DB | raw SQL migration(partial unique, CHECK, 복합 FK, 잠금 쿼리) + 스키마 계약 테스트 | 채택 A-019 |
| PG | **토스페이먼츠, 결제창형 결제**(SDK V2 `widgets()`, 결제창형 키 `gck`/`gsk`) — D-010 변경 2026-11-27. 이전 기준 "결제창 API 개별 연동(API 개별 연동 키, 결제창(구버전) SDK)"은 대체됨 | 확정 D-009, D-010 |
| 본인인증 | **NICE아이디 통합인증 API**(휴대폰 `svc_types: M`) | 확정 D-009 |
| 배포 | Vercel 우선 검토 | **외부 확인 E-007**: 상업적 이용 가능 플랜, 1분 주기 스케줄 지원, 함수 실행시간(confirm 60초 대기 수용), 서울 리전, **NICE 등록용 고정 Outbound IP**(Q-020, NICE 원문: AWS 계열은 별도 문의) |
| DB 호스팅 | 관리형 PostgreSQL, 앱과 같은 리전(서울 권장) | 미선정 |
| 소스 | NAZIR GitHub 저장소(`kkkkmini/NAZIR`) | 채택 |
| 파일 | 객체 저장소 또는 정적 asset(포스터/SVG) | 미선정 |
| 백그라운드 작업 | 스케줄러(1분 주기 필요) + 작업 루틴 | 상품 미선정 |
| Rate limit 저장소 | PostgreSQL 또는 관리형 Redis | 권장 Q-013 |
| 운영 mirror | Google Sheets(읽기 전용 권장 Q-014) | 채택 |

버전과 호스팅 상품은 개발 시작 시 공식 문서·계약 조건을 확인하고 고정한다. 확인되지 않은 플랜 제약을 전제로 구현하지 않는다.

## 3. 모듈형 모놀리스

```mermaid
flowchart TD
  U[관객 브라우저] --> APP[Next.js Application]
  A[관리자 브라우저] --> APP
  APP --> ID[identity]
  APP --> C[catalog]
  APP --> B[booking]
  APP --> P[payments]
  APP --> R[refunds]
  APP --> T[tickets]
  APP --> O[admin / review]
  ID --> DB[(PostgreSQL)]
  C --> DB
  B --> DB
  P --> DB
  R --> DB
  T --> DB
  O --> DB
  JOBS[Background Jobs] --> DB
  JOBS --> PGA
  JOBS --> S[Google Sheets]
  P --> PGA[PaymentProvider adapter] <--> PG[PG]
  ID --> IDA[IdentityProvider adapter] <--> IDP[본인인증사]
```

도메인 모듈:

| 모듈 | 책임 |
|---|---|
| `identity` | 브라우저 바인딩, 본인인증 시작·콜백·claim, 인증 세션, 동일인 주체(subject) |
| `catalog` | 공연·회차·좌석·판매 가능 조건 |
| `booking` | 주문 생성(한도·활성 주문·점유), 취소, 만료(`expireOrder`), 주문 접근 권한 |
| `payments` | 결제 시작, 복귀·펜싱(Tx1/Tx2/Tx3), 판매 확정 호출, 재조회, webhook |
| `tickets` | 판매 확정 트랜잭션 내 티켓 발급, 확인서 |
| `refunds` | 환불 요청·PG 실행 기록·검증·완료, 대사 |
| `admin` | 관리자 인증·권한, 좌석 차단, review case action, 감사 로그 |
| `integrations` | outbox worker, Sheets |

초기에는 마이크로서비스로 분리하지 않는다. 다른 모듈의 데이터를 직접 수정하지 않고 use case 경계를 통해 변경한다. 판매 확정은 `payments`가 `booking`·`tickets`의 use case를 **같은 DB 트랜잭션 안에서** 호출한다(트랜잭션 객체 전달).

## 4. 정상 예매 데이터 흐름 [확정 D-004]

```mermaid
sequenceDiagram
  participant B as 브라우저
  participant S as 서버
  participant IDP as 본인인증사
  participant PG as PG
  B->>S: GET /bootstrap (바인딩 쿠키, CSRF)
  B->>S: POST /identity-verifications {BOOKING}
  S-->>B: 인증창 파라미터 (nonce 기록)
  B->>IDP: 본인인증
  IDP->>S: 콜백 (쿠키 없음)
  S->>IDP: 결과 서버 재조회
  S-->>B: 303 /identity/complete
  B->>S: POST /identity-verifications/{id}/claim (바인딩 일치)
  S-->>B: 인증 세션 쿠키 (30분)
  B->>S: 공연·회차·좌석 조회
  B->>S: POST /orders (한도·활성주문·점유, 7분)
  B->>S: POST /orders/{id}/payments
  S-->>B: 결제창 파라미터 (서버 결정 returnUrl)
  B->>PG: 결제 인증
  PG-->>S: 복귀 (쿠키 없음, nonce)
  S->>S: Tx1 펜싱 커밋 (CONFIRMING, 3분 보호)
  S->>PG: confirm (트랜잭션 밖)
  S->>S: Tx2 판매 확정 + 티켓
  S-->>B: 303 결과 페이지 → 확인서
```

1. 브라우저 바인딩 쿠키 발급.
2. 본인인증(좌석 선택 전 필수) → 서버가 인증사 결과 검증 → 같은 브라우저에서 claim → 인증 세션 발급.
3. 공연·회차·좌석 조회(DB 기반 상태·가격).
4. 주문 생성: 동일인·회차 한도 잠금 → 활성 주문 확인 → 좌석 잠금 → 주문·항목·hold(7분)·접근 세션 원자 생성.
5. 결제 시작: 서버가 DB 금액·허용 수단(카드·간편결제)으로 결제 시도 생성.
6. PG 복귀: hold 유효성 확인 → 펜싱 커밋 → PG confirm(트랜잭션 밖) → 결과 반영.
7. 판매 확정 트랜잭션에서 주문·좌석·결제·티켓·로그·outbox 확정.
8. 모바일 예매 확인서.

좌석을 바꾸려면 주문을 취소하고 4단계부터 다시 진행한다 [확정 D-001].

## 5. 점유·결제 보호·UNKNOWN [확정 D-002, D-003 / 채택 A-001~A-003]

### 5.1 두 종류의 보호 시간

| 구분 | 시간 | 기준 컬럼 | 의미 |
|---|---|---|---|
| 일반 점유 | 7분(연장 없음) | `orders.hold_expires_at` | 결제 확인 진입 전 좌석 보호. 지나면 `expireOrder`로 회수 가능 |
| 결제 확인 보호 | 최대 3분 | `orders.confirm_protected_until` | PG confirm 결과 대기. **지나도 실패·해제하지 않고 UNKNOWN으로 전환**하며 좌석 보호 유지 |

브라우저 타이머는 표시용이다. 판정은 DB 시각(Clock 인터페이스) 기준이다.

### 5.2 트랜잭션과 PG 호출 사이의 상태 전이

```
PENDING/ACTIVE/READY
   │ Tx1 (짧은 트랜잭션: 검증 + 펜싱) ─ 커밋
   ▼
PAYMENT_CONFIRMING/CONFIRMING/CONFIRMING   ← 일반 만료 작업이 회수 불가
   │ PG confirm 호출 (트랜잭션 밖, 멱등 키, timeout 설정값 초기 60초 — §5.2a)
   ├─ 승인 확인 → Tx2 → PAID/CONVERTED/SUCCEEDED(PRIMARY) + 티켓
   ├─ 실패 확정 → Tx2 → (점유 남음) PENDING/ACTIVE/FAILED
   │                    (점유 만료) EXPIRED/EXPIRED/FAILED + 한도 복구
   ├─ 승인 + 금액 불일치 → Tx2 → REVIEW_REQUIRED/CONFIRMING/SUCCEEDED(EXCESS)
   └─ 불명확 → 상태 유지
         │ 3분 경과 → Tx3 → PAYMENT_UNKNOWN/CONFIRMING/UNKNOWN
         ▼
      재조회 작업(백오프) → Tx2 규칙으로 반영
      장기화 → 경보 → review case → 관리자 복구 절차(DECISIONS Q-005)
```

안전성 근거:
- 서버 승인형 PG에서는 confirm을 호출하지 않으면 결제가 발생하지 않는다. 따라서 Tx1 검증 실패, 주문 만료, 새 결제 시도로 대체된 `READY` 결제는 안전하게 폐기할 수 있다. **PG가 서버 승인형을 지원하지 않으면 이 설계는 성립하지 않으므로 PG 선정 필수 요건이다**[외부 확인 E-002].
- Tx1 커밋 후 hold는 `CONFIRMING`이 되어 좌석 partial unique를 계속 점유하고, `expireOrder`는 `PENDING` 주문만 회수한다. 따라서 confirm 호출 중이나 UNKNOWN 중에 좌석이 재판매되지 않는다.
- Tx1과 `expireOrder`는 주문 행 잠금으로 직렬화된다.
- Tx2는 결제가 `CONFIRMING`/`UNKNOWN`일 때만 반영하므로, 복귀·webhook·재조회가 동시에 와도 한 번만 확정된다.
- 프로세스가 confirm 호출 직후 죽어도 상태는 `CONFIRMING`으로 남고, 재조회 작업이 3분 후 UNKNOWN으로 전환해 PG 재조회로 해소한다.

### 5.2a confirm timeout(60초)과 3분 보호의 관계 [채택 A-031]

| 시간 | 의미 | 근거 |
|---|---|---|
| 7분 | 일반 점유. Tx1은 이 안에서만 진입 | 확정 D-002 |
| 3분 | 결제 확인 보호. 좌석을 지키며 결과를 기다리는 시간 | 확정 D-003 |
| 60초(설정값) | confirm HTTP 호출 1회의 timeout | 토스 일반 승인 권장치는 검색만 확인(PROVIDERS §1.8) |
| 10분 | 토스 인증 후 승인 유효시간. 지나면 결제 `EXPIRED` | 토스 원문 |

- 3분 보호 안에서: confirm(멱등 키) → 불명확 → orderId 조회 → `IN_PROGRESS`이면 같은 멱등 키로 재시도(인증 후 10분 이내) → 반복. 60초 timeout이면 2~3회 시도 가능.
  - **[D-010(2026-11-27)으로 대체 — 재검토 대기]** 결제창형(`gsk`)은 orderId 조회를 지원하지 않는다. "orderId 조회"는 저장된 paymentKey 조회(`getPaymentByKey`) + 같은 멱등 키 confirm 재시도로 바뀌며, 상태별 처리는 Q-003·Q-005·sandbox로 확정한다(§6.2). 이 절의 나머지 규칙(3분 보호·좌석 보호·실패 증거 아님)은 그대로다.
- 3분 경과: UNKNOWN 전환, **좌석 보호 유지**(해제·실패 처리 금지). 재조회 작업이 `DONE`이면 확정, `ABORTED`/`EXPIRED`이면 실패 확정.
- 토스 10분 만료 덕분에 "confirm이 토스에 닿지 않은" UNKNOWN은 인증 후 10분 이후 조회로 실패 확정이 가능할 것으로 예상된다(조회 응답 형식 미확인, TEST SBX-06/07). confirm이 토스에서 처리됐다면 조회는 `DONE`을 보여준다.
- 호스팅 함수 실행시간이 60초 대기 + 후처리를 수용하지 못하면 confirm은 요청 처리와 분리된 작업으로 실행한다(E-007).

### 5.3 UNKNOWN이 방치되지 않게 하는 장치

- 재조회 작업: `next_requery_at` 백오프(권장 Q-003). **구현(Step 6 unit 6, 2026-11-29)** — `src/server/payments/recovery.ts` `runPaymentRecovery`, 설정 `recovery-config.ts`, Route §API 4.10a:
  1. **Tx3 sweep:** 보호(3분)가 끝난 `PAYMENT_CONFIRMING` 주문마다 기존 `markConfirmUnknown`(주문별 트랜잭션, 멱등, hold `CONFIRMING` 유지).
  2. **claim:** 짧은 트랜잭션 하나에서 이 provider의 `UNKNOWN` 결제 중 `next_requery_at`이 없거나 지난 것을 `FOR UPDATE SKIP LOCKED`로 골라 `next_requery_at = now + lease`, `requery_count + 1` 후 COMMIT. 새 `next_requery_at` 값이 claim 토큰이다. 작업자가 죽으면 lease가 지나 다시 claim된다(별도 정리 없음). payments 행만, 기다리지 않고(SKIP LOCKED) 잡으므로 quota → order → payments 순서의 다른 트랜잭션과 교착이 생기지 않는다.
  3. **재조회(트랜잭션 밖):** `getPaymentByKey`(Tx1이 저장한 키) → APPROVED: `applyApproval(source PG_REQUERY)`(판매·검토·EXCESS 그대로) / REPORTED `ABORTED`·`EXPIRED`: `settleProvenFailure(PROVIDER_REPORTED)`(`planFailure`가 판정, 마감 경과면 Step 5 `expireOrder`) / 그 밖(`AUTH_ONLY`·`READY`·`CANCELED`…·NOT_FOUND·UNREADABLE·INDETERMINATE·위 처리의 거부·예외): 결제 무변경, claim 토큰이 그대로일 때만 일정에 따라 재예약(`last_verified_at` 기록). 승인 뒤 DB 기록이 실패하면 아무것도 쓰지 않고 lease 만료 뒤 다시 조회한다.
  - confirm은 다시 보내지 않는다(A-031의 같은 키 재시도는 3분 보호 안 한정). 시간·횟수·NOT_FOUND·무응답만으로 실패 처리·좌석 해제·재결제 허용을 하지 않는다 — 일정의 마지막 간격이 무한 반복된다.
  - 설정(미결정 수치, 기본값 = Q-003 권장): `NAZIR_PAYMENT_REQUERY_SCHEDULE_SEC`(기본 `0,60,120,300,600,1200,1800`), `NAZIR_PAYMENT_REQUERY_LEASE_SEC`(120), `NAZIR_PAYMENT_REQUERY_BATCH`(5 — 조회 timeout 10초 × 5 < `maxDuration` 60초), `NAZIR_PAYMENT_UNKNOWN_ALERT_SEC`(1800, 요약의 `prolonged` 집계만 — review case는 쓰지 않음).
  - 토스가 설정되지 않은 환경(Mock)은 PG 조회를 하지 않고 Tx3 sweep만 한다.
- 경보: UNKNOWN 진입, 10분, 30분(review case), 회차 24시간 이내 상향.
- 관리자: `REQUERY`, 증빙 기반 확정(SUPER_ADMIN, Q-005 미결정).
- 사용자 화면: "결제 결과 확인 중, 좌석 보호 중", 재결제 불가, 조회 경로 안내.

### 5.4 결제 상태 기계의 도메인 책임 (Step 6 단위 2, 2026-11-27)

`src/server/payments/state-machine.ts` — **순수 함수**(DB·Provider·시계 없음). Tx1/Tx2/Tx3·결제 시작·복구 작업은 §7 잠금 순서로 행을 읽어 스냅샷을 만들고, 이 모듈이 돌려준 전이만 **한 트랜잭션**에서 쓴다. DB 제약(진행 중 결제 partial unique, PRIMARY ⇔ 확정 결제 지연 trigger, A-042 승인 증거 불변)은 최종 방어로 그대로 둔다.

| 함수 | 책임 | 근거 |
|---|---|---|
| `checkPaymentTransition` / `checkOrderTransition` / `checkHoldTransition` | 단일 행 전이 표(DATABASE §12.1 결제 관련 부분·§12.2 전체·§12.3). 표에 없는 전이·역할·이벤트 거부. `SUCCEEDED`는 나가는 전이 없음 | §12, A-042 |
| `orderPaymentInconsistencies` | 문서화된 전이로 생길 수 없는 조합 탐지(예: `PENDING` + `CONFIRMING` 결제 — Step 5 `expireOrder`/`cancelOrder`의 `needs_review`와 같은 기준). 하나라도 있으면 자동 처리 금지 | §11, Step 5 코드 |
| `canStartPayment` / `canCancelByUser` / `seatsProtected` | `PAYMENT_CONFIRMING`·`PAYMENT_UNKNOWN`·`REVIEW_REQUIRED`에서 새 결제·취소·좌석 해제 거부(`PAYMENT_IN_PROGRESS`). 취소 판정은 Step 5 `cancelOrder`와 동일. **최소 잔여 시간(Q-011)은 여기서 판정하지 않음** — 결제 시작 트랜잭션의 `startHoldCheck`가 판정(아래 "결제 시작과 결제창") | D-003, D-014, A-017 |
| `planTx1` | `PENDING` + `READY` + 모든 hold `ACTIVE` + 복귀 orderId·금액 일치 + `now < hold_expires_at`일 때만 결제·주문·hold 전이와 `confirm_protected_until = now + 3분`. 거부 시 처리는 `NO_CHANGE` 또는 `EXPIRE_ORDER`뿐이며 confirm은 호출되지 않음. **복귀 금액 불일치는 `RETURN_AMOUNT_MISMATCH` + `NO_CHANGE`**(A-055: 브라우저 값은 증거가 아님, 만료 판정보다 먼저 검사해 조작 요청이 만료 경로도 일으키지 않음). `READY → FAILED` 전이는 없음 | §11.6 Tx1, A-055 |
| `planTx3` | 보호 시간 경과 시 결제 `UNKNOWN`·주문 `PAYMENT_UNKNOWN`만. hold는 건드리지 않음 | D-003, A-003 |
| `planFailure` | `FAILED`는 **증거**가 있을 때만: confirm `DECLINED` 또는 조회 `ABORTED`/`EXPIRED`. timeout·NOT_FOUND·READY/AUTH_ONLY 등은 거부, 관리자 증빙은 Q-005 미결정이라 거부. 점유 남음 → `PENDING`·hold `ACTIVE`, 만료 → `EXPIRED`·hold `EXPIRED`·한도 반환 | A-031, §11.6 Tx2 |
| `decideApproval` | 승인 보고 → `SELL`(PRIMARY·PAID·hold CONVERTED·좌석 SOLD·티켓) / `REVIEW`(EXCESS, 주문 `REVIEW_REQUIRED` 또는 유지) / `REFUSE`(다른 결제의 승인, 이미 반영, 저장 불가). 판매 조건: 미매핑 필드 없음, **기대 MID 일치**(설정이 없으면 판매하지 않음), 승인 = 요청 = 주문 금액·KRW, 허용 수단, 모든 hold `CONFIRMING`·좌석 `AVAILABLE`·소유자 없음  **A-056:** `PENDING` 주문의 `FAILED` 결제가 승인되면 `REVIEW`(EXCESS, 주문 `REVIEW_REQUIRED`, hold 미포함 = 유지, 같은 주문의 `READY` 시도 `cancelReady`, `caseType = EXCESS_PAYMENT`) | §11.6, §11.7, A-030, A-032, A-056 |
| `approvalColumnsFor` | A-042 단일 승인 UPDATE의 컬럼. Provider `methodRaw` → Step 2 `paymentApprovalMethodColumns`의 `rawMethod`(기존 파일 변경 없음). 저장할 수 없는 승인은 null | A-038, A-039 |

**A-056 상태의 좌석 보호와 남은 공백:** 늦은 승인 후 hold는 `ACTIVE`로 남는다. Step 5 `expireOrder`·주문 생성 사전 정리는 `PENDING` 주문만 다루므로 해제하지 않고, 좌석은 유효 hold partial unique로 다른 주문이 점유할 수 없다(DB 테스트 LA-03·LA-04). 다만 Step 5 공개 좌석 표시(`seat-display.ts`)는 `ACTIVE` hold의 주문 `hold_expires_at`이 지나면 좌석을 `AVAILABLE`로 표시한다 — 고객이 고른 뒤 `SEAT_UNAVAILABLE`을 받는 UX 문제(정합성 문제 아님, Step 5 코드라 이번에 변경하지 않음). review case 행 생성(severity·dedupe 키)은 Tx2 단위에서 하며 아직 구현되지 않았다.

`[추론]`으로 둔 규칙(사용자 결정 전 임시 기본값, fail-closed): 기대 MID가 없거나 다르면 판매하지 않음, 미매핑 필드가 있으면 판매하지 않음, KRW 외 통화는 금액 불일치로 취급. 이 세 경우와 MID 문제에는 기존 `review_cases.case_type`이 없어 `caseType = null`을 돌려준다(새 유형은 CHECK 변경 = migration, 미실시). 목록과 테스트: TEST_PLAN §7.2. **[2026-11-28 사용자 결정으로 대체 — Step 6 단위 3c]** 기대 MID는 `TOSS_EXPECTED_MIDS` 허용 목록과 정확히 일치해야 하며, 목록이 없거나 불일치면 정상 경로는 아무것도 쓰지 않고 거부(`MERCHANT_ID_UNVERIFIED`). 증거 누락(미매핑, PG 거래 ID·MID 없음)은 `EVIDENCE_INCOMPLETE` → `APPROVAL_EVIDENCE_INCOMPLETE`(CRITICAL). 요청·승인 수단 불일치는 `METHOD_MISMATCH` → `DISALLOWED_METHOD`. `ReviewPlan.caseTypes`가 해당 유형을 모두 돌려주고, severity가 정해진 유형(`EXCESS_PAYMENT`·`APPROVAL_EVIDENCE_INCOMPLETE`·`UNFULFILLABLE_APPROVAL` = CRITICAL)만 사안 행을 쓴다(`REVIEW_CASE_SEVERITY`, `src/server/payments/records.ts`). DATABASE §19.20.

**Tx1·Tx3 DB 트랜잭션 (Step 6 단위 3a, 2026-11-28).** `src/server/payments/tx1.ts`(`enterConfirm`), `tx3.ts`(`markConfirmUnknown`), 공통 잠금·스냅샷 `tx-common.ts`. 둘 다 Step 5 `runBookingTx`(READ COMMITTED, `SET LOCAL` 시간 제한, 40P01·40001·55P03 재시도, 503 `DATABASE_BUSY`) 안에서 §7 순서로 잠그고, 판정은 위 순수 함수(`planTx1`·`planTx3`)가 한다. API Route·복귀 페이지·PG confirm 호출·Tx2·재조회 worker는 이 단위에 없다.

| | Tx1 `enterConfirm({provider, merchantPaymentRef, providerPaymentId, amount})` | Tx3 `markConfirmUnknown(orderId)` |
|---|---|---|
| 잠금 | 결제 시도 조회(무잠금) → `purchase_quotas`(Step 5 `ensureAndLockQuota`) → `orders` → 주문의 `payments`(id 순) → 주문 항목의 `session_seats`(Step 5 `lockSeatsSorted`, id 순) → `seat_holds`(UPDATE) | `purchase_quotas` → `orders` → `payments`. 좌석·hold는 잠그지도 쓰지도 않음 |
| 판정 시각 | 모든 잠금 뒤 DB `clock_timestamp()`를 **한 번** 읽고 같은 값을 UPDATE 조건(`hold_expires_at > 판정 시각`)·`confirm_started_at`·`confirm_protected_until = 판정 시각 + 3분`에 사용. 잠금 대기 중 점유 만료가 지나면 만료로 판정(TX1-17) | 같은 방식, 조건 `confirm_protected_until <= 판정 시각`, `unknown_since = 판정 시각` |
| 성공 | 결제 `READY → CONFIRMING`(+`provider_payment_id` 저장), 주문 `PENDING → PAYMENT_CONFIRMING`, 모든 hold `ACTIVE → CONFIRMING`, 결제·주문 상태 로그(source `RETURN`). 커밋 후에만 `confirming` 반환 — 호출자는 그 뒤에만 PG confirm을 호출할 수 있다 | 결제 `CONFIRMING → UNKNOWN`, 주문 `PAYMENT_CONFIRMING → PAYMENT_UNKNOWN`, 로그(source `SYSTEM` — PG를 조회하지 않았으므로). **hold `CONFIRMING` 유지, 한도·좌석 불변, `next_requery_at` 미설정(Q-003)** |
| 거부 | 아무것도 쓰지 않음(`NO_CHANGE`): 입력 형식 오류(DB 접근 없음), 시도 없음, provider 불일치, `READY` 아님(중복·재전송·교체된 시도), 주문 `PENDING` 아님, **복귀 금액 불일치(A-055)**, hold 누락·비 `ACTIVE`, 좌석이 `AVAILABLE`이 아니거나 판매 소유자 있음·회차 불일치, 다른 시도에 저장된 paymentKey, 이 시도에 저장된 다른 paymentKey, 정합성 위반. 점유 만료는 `EXPIRE_ORDER`: Tx1 트랜잭션은 쓰지 않고 이어서 Step 5 `expireOrder(orderId, "SYSTEM")`를 **별도 트랜잭션**으로 실행 | `not_due`·`not_confirming`(이미 UNKNOWN·SUCCEEDED·FAILED 등)·`inconsistent`(보고만) — 아무것도 쓰지 않음 |
| 최종 방어 | `payments_provider_payment_id_uq`(동시 Tx1의 같은 paymentKey → 23505 → `PAYMENT_KEY_CONFLICT`, 롤백), 진행 중 결제 partial unique, `orders_confirm_protected_until_ck` | 같은 CHECK |

- **좌석을 잠그는 이유:** hold trigger `seat_holds_live_seat_guard`는 같은 좌석의 live → live 전이(`ACTIVE → CONFIRMING`)에서 좌석을 잠그지도 검사하지도 않는다(DATABASE §19.14). 그래서 좌석 상태 확인이 COMMIT까지 유효하려면 Tx1이 §13.2 5단계에서 좌석을 직접 잠가야 한다(TX1-04b). 같은 좌석의 다른 주문 생성과는 순환 대기가 없다(TX1-12).
- **`expireOrder`와의 경합:** 둘 다 quota → order 순서로 잠그므로 직렬화되고, 결과는 항상 A(결제·주문·hold 모두 CONFIRMING) 또는 B(주문 EXPIRED·hold EXPIRED·시도 CANCELED·paymentKey 미저장) 중 하나다(TX1-20 a~f, 실제 동시 실행 포함). Tx3 이후에도 `expireOrder`·`runExpiryBatch`는 주문을 건드리지 않는다(TX3-06·07).
- **outbox:** Tx1·Tx3에 대한 이벤트 유형이 정의돼 있지 않아 쓰지 않는다(새 유형 정의는 이 단위 범위 밖).

**Tx2 EXCESS 정산 (Step 6 단위 3b, 2026-11-28).** `src/server/payments/tx2-excess.ts` `settleExcessApproval({provider, approved, source})` — 실제 PG 승인(정규화된 `APPROVED`)이 더 이상 판매를 확정할 수 없을 때 그 사실만 기록한다. 잠금은 quota → order → 주문의 payments(id 순)이며 좌석·hold·티켓은 잠그지도 쓰지도 않는다. 판정은 `decideApproval`에 **fail-closed 정책**(허용 수단 없음, 기대 MID 없음)을 넣어 한다: EXCESS 분기는 정책을 보지 않으므로 H2가 막지 않고, 정상 경로 판정은 SELL이 될 수 없으며 여기서는 거부한다.

| 경로 | 조건 | 쓰기(한 트랜잭션) |
|---|---|---|
| `PENDING_REVIEW` | 주문 `PENDING`, 결제 `FAILED`(A-056) 또는 `CANCELED`(별도 결정) | 결제 → `SUCCEEDED`/`EXCESS`, 주문 → `REVIEW_REQUIRED`, 같은 주문의 `READY` → `CANCELED`, hold 유지 |
| `PAID_EXTRA` | 주문 `PAID`, 결제 `FAILED`/`CANCELED`(PAY-16) | 결제 → `SUCCEEDED`/`EXCESS`. 주문·PRIMARY 결제·티켓·좌석·hold 불변 |
| `CLOSED_ORDER` | 주문 `EXPIRED`/`CANCELED`, 결제 `FAILED`/`CANCELED` | 결제 → `SUCCEEDED`/`EXCESS`. 주문·hold 불변 |
| `REVIEW_IN_FLIGHT`(Unit 3d, 2026-11-29) | 주문 `REVIEW_REQUIRED`, 결제 자체가 `CONFIRMING`/`UNKNOWN` | 결제 → `SUCCEEDED`/`EXCESS`. 주문·확정 결제·다른 결제·좌석·hold·티켓·한도·환불 불변, `ORDER_PAYMENT_EXCESS`만 |
| `ADDITIONAL_EXCESS`(2026-11-28 보완) | 주문 `REVIEW_REQUIRED`/`PAYMENT_CONFIRMING`/`PAYMENT_UNKNOWN`/`UNFULFILLED`/`REFUNDED`, 결제 `FAILED`/`CANCELED` | 결제 → `SUCCEEDED`/`EXCESS`. 주문(상태·시각)·다른 결제(PRIMARY·`CONFIRMING`·`UNKNOWN`)·티켓·좌석·hold·한도·환불 불변 |
| 공통 | | 승인 증거는 상태·role과 함께 **한 UPDATE**(A-042, 이전 상태 조건), 결제·주문 로그(source = 입력 `WEBHOOK`/`PG_REQUERY`/`RETURN`), `review_cases(EXCESS_PAYMENT, CRITICAL, OPEN, dedupe_key = payment:<id>)` — open partial unique를 충돌 대상으로 `ON CONFLICT DO NOTHING`, 기존 OPEN·IN_PROGRESS 사안은 재사용, `RESOLVED`는 새 OPEN을 막지 않음. 한도·좌석·티켓·outbox 쓰기 없음 |

- **거부(쓰기 없음):** 이미 `SUCCEEDED`(`already_applied` — 재통지·동시 통지), 다른 결제의 승인(`WRONG_PAYMENT`), 저장할 수 없는 증거(`UNRECORDABLE_APPROVAL`), 다른 결제에 이미 있는 paymentKey·PG 거래 ID(unique → `KEY_CONFLICT`), 정합성 위반, 정상 경로와 **`CONFIRMING`/`UNKNOWN` 결제 자체의 승인**(`NOT_EXCESS_PATH` — 판매 단위, 주문 상태와 무관), 분류에 없는 조합(`OUT_OF_SCOPE`, fail-closed 기본값). 마지막 두 경우는 로그를 남긴다. 2026-11-28 보완 전에는 `ADDITIONAL_EXCESS`의 주문 상태들이 `OUT_OF_SCOPE`였다.
- **outbox:** 이벤트 유형이 정의돼 있지 않아 쓰지 않는다. Sheets는 읽기 전용 mirror(Q-014)이고 worker는 P1이라 DB 정합성에는 영향이 없다. 다만 mirror는 `REVIEW_REQUIRED` 전이를 다음 이벤트 전까지 반영하지 못한다(이벤트 계약 결정 필요). **[2026-11-28 대체 — 단위 3c]** 이벤트 계약 확정(DECISIONS A-022): EXCESS 경로는 `ORDER_PAYMENT_EXCESS`(+ 주문이 바뀌면 `ORDER_REVIEW_REQUIRED`)를 쓴다.

**Tx2 정상 판매 (Step 6 단위 3c Checkpoint B, 2026-11-28).** `src/server/payments/tx2-sale.ts` — `confirmSale(deps, {provider, approved, source}, policy)`, 단일 진입점 `applyApproval`(결제가 `FAILED`/`CANCELED`이면 EXCESS 정산으로 넘김). 정책(`ApprovalPolicy`: 허용 수단, `expectedMerchantIds`)은 호출자가 주입한다 — 결제 시작 API·설정 연결은 후속 단위.

| 판정 | 쓰기(한 트랜잭션, 잠금 quota → order → payments → session_seats(id 순) → seat_holds → tickets) |
|---|---|
| SELL — 결제 `CONFIRMING`/`UNKNOWN`, 주문 `PAYMENT_CONFIRMING`/`PAYMENT_UNKNOWN`, 확정 결제 없음, 금액 3중 일치·KRW, `mId` 허용 목록 일치, 허용 수단 = 요청 수단, 증거 완전(`approvedAt`·PG 거래 ID·`mId`·미매핑 없음), hold 전부 `CONFIRMING`, 좌석 전부 이 회차·`AVAILABLE`·소유자 없음 | 좌석 `SOLD`(`sold_order_item_id`), hold `CONVERTED`, 결제 `SUCCEEDED`/`PRIMARY`(증거 한 UPDATE, A-042), 주문 `PAID`(`confirmed_payment_id`·`paid_at`·`closed_at`), 항목마다 티켓 1장(`NZR-<UUIDv4>`), 주문·결제·좌석 로그, `ORDER_PAID`. 한도 불변 |
| REVIEW — 위 조건 중 하나라도 실패(금액·수단·M3·**MID 불일치**(Unit 3d)·증거·좌석) | 결제 `SUCCEEDED`/`EXCESS`, 주문 `REVIEW_REQUIRED`, hold `CONFIRMING` 유지, 좌석·티켓 없음, 해당 사안 전부(Unit 3d부터 모두 CRITICAL: `UNFULFILLABLE_APPROVAL`·`AMOUNT_MISMATCH`·`DISALLOWED_METHOD`·`MERCHANT_ID_MISMATCH`·`APPROVAL_EVIDENCE_INCOMPLETE`), `ORDER_PAYMENT_EXCESS` + `ORDER_REVIEW_REQUIRED` |
| 기록 불가 증거 | `APPROVAL_EVIDENCE_INCOMPLETE` 사안만(보호 상태 유지). `FAILED`/`CANCELED` 결제 + `PENDING` 주문이면 EXCESS 정산이 주문을 `REVIEW_REQUIRED`로 바꿔 좌석을 보호(Unit 3d) |
| 쓰기 없음 | MID 허용 목록 없음(설정 오류, 모든 경로), 다른 결제의 승인, 정합성 위반(문서화된 전이로 생길 수 없는 주문 상태의 진행 중 결제 포함), 키 충돌 |
| EXCESS 정산으로 넘김 | 결제 `FAILED`/`CANCELED`, 또는 주문 `REVIEW_REQUIRED`의 진행 중 결제(Unit 3d `REVIEW_IN_FLIGHT`) |
| 멱등 | 이미 `SUCCEEDED` → `already_applied` |

부분 판매·고아 티켓은 생기지 않는다: 문장 실패와 COMMIT 시점 지연 trigger 실패(PRIMARY ⇔ 확정 결제, `SOLD` 좌석의 live hold 없음) 모두 전체 롤백된다. 중복 티켓은 결제 상태 재확인(잠금 아래)과 `tickets.order_item_id` UNIQUE·좌석별 유효 티켓 partial unique가 막는다.

**결제 시작과 결제창 (Step 6 unit 4, 2026-11-29 — Q-011 확정, D-016).**

| 단계 | 위치 | 하는 일 | 하지 않는 일 |
|---|---|---|---|
| 1. 주문 확인 화면 | `/booking/order?orderId=`(DB 출처) → `loadLiveCheckout`(읽기 전용, 이 브라우저 BOOKING 세션 소유만) | 서버 값만 표시: 좌석·합계(`orders.total_amount`)·DB 마감·DB 시각·허용 수단·공개 결제창 값(`gck`, variantKey, orderName) | 잠금·쓰기·세션 갱신, 수단 선택 UI |
| 2. 결제창 렌더 | 브라우저 `live-checkout.tsx` + SDK V2 | `loadTossPayments` → `widgets(ANONYMOUS)` → `setAmount(서버 금액)` → `renderPaymentWindow` | 금액 계산 |
| 3. `paymentRequest` | 브라우저 → `POST /orders/{id}/payments` | 고른 수단을 보수적으로 매핑(`toss-method.ts`, 모르는 값 거부) → 시작 API → 응답 금액·orderName·clientKey가 렌더 값과 같을 때만 `requestPayment()`(Redirect) | 같은 요청 두 번(이중 클릭·결제창 버튼 재클릭 차단) |
| 4. 시작 트랜잭션 | `start-payment.ts` `startPayment`(한 `runBookingTx`) | 세션 → 멱등 → 소유 → quota → order → payments → **판정 시각 1회** → Q-011·판매·hold 검사 → 기존 `READY` 취소·새 `READY`·로그·멱등 결과 | PG 호출(트랜잭션 안·밖 모두 없음), 점유 연장 |
| 5. 복귀 | `GET /payments/return/toss/{success\|fail}` → 303 결과 화면 | ref → 주문 조회만 | 상태 변경, confirm, 성공 표시 |
| 6. 결과 화면 | `/booking/orders/{id}/result`(DB 출처) | 서버 주문 상태 표시. `PENDING`이면 중립 "확인 중" | 화면이 결과 판정 |

- **허용 목록 한 곳:** `RuntimeConfig.payment.methods` → `method-policy.ts`가 공개 목록(`publicPaymentMethods`), 시작 검사(`checkRequestedMethod`), Tx2 `ApprovalPolicy`(`approvalPolicyFor`: 허용 목록 + 토스 `TOSS_EXPECTED_MIDS` / Mock `mock_mid`)를 모두 만든다. 표시와 승인 판정이 어긋날 수 없다.
- **경쟁 조건:** Q-011 판정과 쓰기가 같은 잠금 아래에 있어, 판정 뒤 다른 트랜잭션이 주문을 만료·취소·confirm 진입시킬 수 없다(모두 quota → order 순서로 대기). 같은 주문의 동시 시작은 직렬화되어 `READY`는 항상 1건(partial unique가 최종 방어).
- **Unit 5(2026-11-29) 연결:** 5단계 복귀가 `confirm-flow.ts` `processSuccessReturn`으로 바뀌었다 — Tx1 COMMIT 뒤 트랜잭션 밖 `TossPaymentProvider.confirm`(`providers/toss.ts`: gsk Basic 인증, 고정 base URL, `redirect: "error"`, AbortSignal timeout 1회) → `applyApproval` / `settleProvenFailure`(`tx2-failure.ts`, `planFailure` 적용, 마감 경과 시 Step 5 `expireOrder`) / 무변경. 예외(PG 승인 뒤 DB 실패 등)도 무변경으로 남겨 복구(Unit 6, `getPaymentByKey`)가 찾게 한다. 6단계 결과 화면은 DB 상태를 표시하고 `GET /orders/{id}/payments/{paymentId}`(Tx3 hook 포함)를 polling한다. **Unit 6 연결 지점:** `PAYMENT_UNKNOWN`(및 보호 경과 `PAYMENT_CONFIRMING`) 결제를 `next_requery_at` 기준으로 골라 `getPaymentByKey` → APPROVED는 `applyApproval(source PG_REQUERY)`, REPORTED ABORTED/EXPIRED는 `settleProvenFailure(PROVIDER_REPORTED)`, 그 밖은 무변경; 같은 멱등 키 confirm 재시도는 `confirmIdempotencyKey(paymentId)`.
- **알려진 공백:** 실제 좌석 점유·주문 생성 화면은 아직 dev 전용이라(통합 브랜치 기준), 실 주문으로 이 화면에 들어오는 경로는 `POST /orders` 응답의 주문 ID로 `/booking/order?orderId=`를 여는 것뿐이다. 화면 연결은 별도 단위.

## 6. 외부 연동과 Provider Adapter [채택 / Q-008, 확정 D-009·D-010]

PG(토스페이먼츠)와 본인인증(NICE아이디)은 adapter로 격리한다. 외부 응답의 중복·지연·순서 역전·timeout을 정상 예외로 처리한다. **PG·인증사 네트워크 호출을 DB 트랜잭션 안에서 수행하지 않는다.**

**정규화 원칙:** 업체 고유 데이터와 응답 형식(토스 `DONE`·`IN_PROGRESS`·한글 `method` 문자열·`easyPay` 코드, NICE `web_transaction_id`·`ticket`·암호화 결과·필드명)은 **adapter 내부에서만** 다룬다. 도메인 계층에는 아래 표의 정규화 결과만 전달한다. 원문 미확인 동작은 adapter 설정값으로 두고 sandbox에서 확인한다(`PROVIDERS.md`).

### 6.1 IdentityProvider (NICE아이디 통합인증 기준)

| 메서드 | 입력(도메인 → adapter) | 정규화 출력(adapter → 도메인) | NICE 구현(adapter 내부, 원문 PROVIDERS §2.2) |
|---|---|---|---|
| `startVerification` | purpose, `requestRef`(NAZIR 인증 ID에서 파생, 20~50자), 서버 결정 `returnUrl` | `{ launchUrl, providerContext }` — providerContext는 불투명 값으로 DB에 암호화 저장 | 토큰 캐시의 접근토큰으로 `auth/url` 호출(`svc_types: ["M"]`, `method_type`), 응답 `transaction_id`·인증 URL(10분 유효) |
| `completeVerification` | 콜백 요청(쿼리/본문), 저장된 providerContext | `{ status: VERIFIED \| FAILED \| CANCELED \| EXPIRED, providerTransactionRef, name, phone, subjectKey: { type: DI \| CI \| PHONE, hmac } }` | `web_transaction_id` + `request_no` + `transaction_id`로 `auth/result` 호출 → 키 유도(PBKDF2) → 무결성 검증·복호화(AES-GCM) → 필드 정규화 |
| `capabilities` | — | `{ callbackMethods, serverSideResult: true, stableKeyTypes, contextTtlSec }` | — |

- **동일인 식별값 원문(DI/CI)은 adapter 안에서 즉시 HMAC 처리**한다(주입된 hasher 사용). 원문은 도메인·DB·로그에 존재하지 않는다.
- `birthdate`·`gender`·`national_info` 등 정책상 불필요한 항목은 adapter에서 폐기한다.
- 접근토큰(24시간)·`ticket`·`iterators`는 공유 토큰 캐시에 두고 providerContext에는 참조 ID만 넣는다(§6.7).
- 결과 요청 기한·재조회 가능 여부·토큰 동일성 요건은 **미확인** — 실패 시 `FAILED`로 처리하고 재인증을 안내한다.

### 6.2 PaymentProvider (토스 결제창형 결제 기준 — D-010, 2026-11-27 변경)

**책임 분리.** 결제창형은 브라우저의 토스 SDK가 결제창을 띄우므로 서버 adapter에 `createCheckout`이 없다.

| 위치 | 책임 |
|---|---|
| 브라우저(토스 SDK V2) | 공개 클라이언트 키(`gck`)로 `widgets({ customerKey: "ANONYMOUS" })` 초기화, 서버가 정한 금액으로 `setAmount`, `renderPaymentWindow({ orderName, variantKey? })`, `paymentRequest` 콜백에서 서버가 정한 `orderId`·`orderName`·successUrl·failUrl로 `requestPayment`(Redirect), `cancel` 처리. `paymentRequest`의 값은 UI 정보일 뿐 성공 증거가 아니다 |
| 서버 결제 시작 API(Step 6 unit 4 구현, §5.4 "결제 시작과 결제창") | 금액·`orderId`(= `merchant_payment_ref`)·`orderName`·복귀 URL 결정, 브라우저에 공개 키와 이 값만 전달(시크릿 없음) |
| 서버 PaymentProvider | PG confirm, `paymentKey` 조회, 응답 정규화, 오류 분류. 웹훅 검증·파싱은 E-012 해소 전 **포함하지 않음** |

계약(`src/server/payments/providers/types.ts`):

| 메서드 | 입력 | 정규화 출력 | 토스 대응(`toss-mapping.ts`, 순수 함수) |
|---|---|---|---|
| `confirm` | `providerPaymentId`(paymentKey), `merchantPaymentRef`(orderId), 서버 금액, 결제 시도별 고정 `idempotencyKey` | `APPROVED{ payment }` / `DECLINED{ code }` / `INDETERMINATE{ reason }` | `POST /v1/payments/confirm` + `Idempotency-Key`. DECLINED는 원문 에러 카탈로그의 승인 거절 코드(4xx)만. timeout·전송 오류·5xx·429·`ALREADY_PROCESSED_PAYMENT`·처리 중·키/설정 오류·미분류 코드·다른 paymentKey/orderId의 200은 INDETERMINATE |
| `getPaymentByKey` | `providerPaymentId` | `APPROVED` / `REPORTED{ state: READY\|AUTH_ONLY\|ABORTED\|EXPIRED\|CANCELED\|PARTIAL_CANCELED\|WAITING_FOR_DEPOSIT }` / `NOT_FOUND` / `UNREADABLE` / `INDETERMINATE` | `GET /v1/payments/{paymentKey}`. orderId 조회는 `gsk`로 불가(PROVIDERS §1.11) |

- `payment`(`NormalizedApprovedPayment`): `providerPaymentId`, `merchantPaymentRef`, `approvedAmount`(`totalAmount`), `currency`, `merchantId`(`mId`, 누락·비정상이면 `unmapped` — 기대 MID 대조는 도메인 책임, 허용 목록 `TOSS_EXPECTED_MIDS`(2026-11-28, staging·production에서 Toss 사용 시 필수)), `approvedAt`, `pgTransactionId`(`lastTransactionKey`, DEPRECATED `transactionKey` 미사용), `methodType`(`CARD`/`EASY_PAY`/`DISALLOWED`), `methodRaw`(PG 라벨 원문), `cardCompany`(카드사 영문 코드), `easyPayProvider`(NAZIR 값), `unmapped`(확실히 대응할 수 없는 필드 목록 — **비어 있지 않으면 도메인은 자동 PRIMARY 확정 금지**).
- **INDETERMINATE·REPORTED·NOT_FOUND는 실패 증거가 아니다**(D-003, A-031). 상태별 최종 처리(FAILED 확정 여부)는 복구 정책(Q-003·Q-005)과 sandbox 결과로 정한다.
- 복구 경로: orderId 조회가 없으므로 **같은 멱등키 confirm 재시도 + 저장된 paymentKey 조회**. 따라서 Tx1은 success 복귀의 `paymentKey`를 `provider_payment_id`에 기록·커밋한 뒤 confirm을 호출해야 한다. **Tx1의 기록·커밋은 구현됨(Step 6 단위 3a, §5.4)** — confirm 호출 자체는 후속 단위.
- 이전(2026-11-15) 결제창(구버전) 기준 표의 `listEnabledMethods`·`createCheckout`·`capabilities`는 결제창형에서 adapter 책임이 아니다. 결제수단 노출은 토스 어드민 설정 + 서버 허용 목록(D-012)으로 하고, 허용 목록 API는 결제 시작 단위에서 정한다.
- 허용 목록 검증(A-030): `APPROVED` 응답의 `methodType`/`cardCompany`/`easyPayProvider`가 결제 시작 시점 허용 목록 밖이면 도메인은 자동 확정하지 않는다(`EXCESS` + review case). `methodRaw`는 PG가 보고한 결제수단 라벨 **원문**(예: 토스 `method`)이며 adapter는 정규화·마스킹 없이 그대로 반환한다. 도메인이 `DISALLOWED`를 `OTHER`로 저장하며 `payments.provider_method_raw`에 원문을 남기고(`OTHER`이면 필수), 사용자의 요청 수단은 `payments.requested_method_type`에 생성 시 기록되어 승인 때 바뀌지 않는다(A-039, DATABASE §7.1).

### 6.3 Mock adapter (테스트 Provider 범위)

| 구분 | Mock이 재현해야 할 것 |
|---|---|
| PaymentProvider | 정상 승인, 거절, confirm timeout(INDETERMINATE), INDETERMINATE 후 지연 승인, 멱등 키 재요청 시 첫 응답 반환·처리 중 409, 인증 후 10분 경과 시 EXPIRED, 중복 승인, 금액 불일치, 허용 외 수단·카드사·간편결제사, 조회 장애, 웹훅 중복·순서 역전·서명 위조·서명 헤더 없음·미매칭, 부분·전체 취소 내역 |
| IdentityProvider | 정상 인증(테스트 인물별 고정 DI 생성), 실패·취소, 결과 위변조(무결성 실패), 결과 재사용, 콜백 위조, URL 10분 만료, 토큰 캐시 유실 |
| 제어 방식 | 시나리오 선택은 local·test에서만 등록되는 제어 엔드포인트 또는 테스트 코드 주입으로만 가능 |

Mock은 서버 전용 모듈이며 클라이언트 번들에 포함하지 않는다.

### 6.4 Google Sheets

핵심 DB 변경과 outbox 이벤트는 같은 트랜잭션, Sheets 전송은 비동기. aggregate 단위 순차 처리와 version 비교로 오래된 이벤트가 최신 행을 덮어쓰지 않게 한다. 전화번호는 마스킹. Phase 1 역반영 없음 권장(Q-014).

### 6.5 Provider 실행 단계와 운영 차단 [채택 A-024~A-026, 확정 D-013]

| 단계 | PG | 본인인증 | 허용 환경 |
|---|---|---|---|
| `MOCK` | 서버 내부 시뮬레이터(§6.3) | 서버 내부 시뮬레이터(§6.3) | local, test(CI) |
| `SANDBOX` | 토스 결제창형 테스트 키(`test_gck`/`test_gsk`, D-010 — 2026-11-29 기동 검사 반영; API 개별 연동 `ck`/`sk`는 거부) | NICE: 별도 무료 테스트 환경이 없음(원문) → 계약·과금 시작 후 실제 인증으로만 가능. 스테이징 사용 규칙은 Q-019 | local, staging |
| `LIVE` | 토스 결제창형 라이브 키(`live_gck`/`live_gsk`) — **E-012 확인 전까지 production Toss 기동 거부** | NICE 운영 client(등록된 Outbound IP) | production만 |

**서버 시작 단계 검사(fail-closed):**
1. 실행 환경 값(`local`/`test`/`staging`/`production`)을 명시 설정으로 읽는다. **값이 없거나 알 수 없으면 production으로 간주**한다.
2. production에서 PaymentProvider 또는 IdentityProvider가 `MOCK`이면 **기동 실패**.
3. production에서 토스 키가 `live_`로 시작하지 않거나 클라이언트·시크릿 키 세트가 맞지 않으면 **기동 실패**(접두사 규칙 원문).
4. production에서 NICE 설정(client_id 존재, 운영 엔드포인트)이 없으면 **기동 실패**. NICE는 테스트·운영 키 구분 규칙이 문서로 확인되지 않았으므로, 환경별 client_id 허용 목록을 설정으로 관리한다(미확인 사항).
5. staging에서 토스 `live_` 키는 기동 실패(운영 키는 운영 서버에만 — 원문 권고).
6. Mock 제어 라우트는 local·test에서만 등록한다. 그 외 환경에서는 라우트가 존재하지 않는다(404).
7. 서버는 비밀값 없이 provider 단계를 상태 정보로 노출하고 배포 후 점검 항목에 포함한다.

**Mock 코드 빌드 제거 비교(A-026):**

| 안 | 보안 효과 | 비용 | 판단 |
|---|---|---|---|
| 런타임 차단만(위 검사) | 설정 실수·환경 변수 누락을 기동 실패로 차단 | 낮음 | **채택** |
| 운영 빌드에서 Mock 제거 | 운영 번들에 Mock 코드 부재 | 환경별 빌드 분기 → staging 검증 산출물과 운영 산출물이 달라짐, 조건부 import 관리 | 필수로 하지 않음(추후 선택) |

런타임 차단으로 남는 위험은 서버 코드·설정 저장소 자체가 변조되는 경우이며, 이는 빌드 제거로도 막히지 않고 배포 권한 통제로 다룬다.

**DB에 단계를 저장하지 않는 이유(A-025):** DATABASE §14.2.

### 6.6 웹훅 처리 구조 [채택 A-027]

```
토스 ──POST──▶ 수신 엔드포인트: 서명 검증 → dedupe 저장 → 200 (10초 이내, 상태 변경 없음)
                                   │
                                   ▼
                        웹훅 처리 작업(비동기): 결제 조회 API → 대조(orderId·금액·상태·MID) → Tx2 규칙 반영
```

- 웹훅은 결제 성공의 직접 증거가 아니다. 반영 근거는 조회 결과뿐이다.
- 수신 엔드포인트는 DB 저장 1회 외에 외부 호출을 하지 않는다.
- 실패 이벤트는 재처리, 반복 실패는 review case. 토스는 미응답 시 최대 7회 재전송(원문).

### 6.7 비밀값과 거래 문맥 [채택 A-028]

| 종류 | 예 | 저장 위치 |
|---|---|---|
| 고정 비밀값 | 토스 시크릿 키·보안 키, NICE client_id/secret, HMAC 키, 개인정보·문맥 암호화 키 | **서버 Secret 관리 체계만**(환경별 분리). DB·저장소·로그 금지 |
| 공유 단기 자격 | NICE 접근토큰(24시간)·`ticket`·`iterators` | 암호화된 공유 토큰 캐시(만료 < 24시간, 저장소 Q-013) |
| 거래별 임시 문맥 | NICE `request_no`·`transaction_id`·토큰 참조 ID | `identity_verifications.provider_context_encrypted`(검증 후 삭제) |
| 거래 식별자 | 토스 `paymentKey`·`orderId`·취소 `transactionKey` | `payments`, `refunds` 컬럼(평문 — 시크릿 키 없이는 API 호출 불가, 원문) |

## 7. 트랜잭션·동시성 경계

트랜잭션 필수: 주문 생성(한도·활성 주문·다중 좌석 점유), 취소, `expireOrder`, 결제 시작, Tx1/Tx2/Tx3, 판매 확정·티켓, 관리자 차단·해제, 환불 요청·완료, review action, 인증 claim, 로그·감사·outbox 생성.

- **전역 잠금 순서**: `purchase_quotas` → `orders` → `payments` → `refunds` → `session_seats`(id 순) → `seat_holds` → `tickets` (DATABASE §13.2).
- 한 트랜잭션은 한 주문의 상태만 바꾼다. 다른 주문의 만료 회수는 `expireOrder` 별도 트랜잭션.
- 동일인 한도: `purchase_quotas` 행 잠금 + CHECK. 단순 COUNT 후 INSERT 금지.
- 최종 방어: partial unique(좌석 유효 점유, 활성 주문, 진행 중 결제, 유효 티켓), 확정 결제 FK, 소유 FK, 환불 CHECK.
- deadlock 발생 시 PostgreSQL이 한쪽을 중단하며, 서비스는 제한 횟수 재시도.
- interactive transaction timeout을 명시하고 트랜잭션 안에서 외부 호출 금지.
- 실제 PostgreSQL에서 동시성 테스트.

## 8. 백그라운드 작업

| 작업 | 주기(권장) | 역할 |
|---|---|---|
| hold 만료 | 1분(권장, Q-038) | `PENDING` + `hold_expires_at` 경과 주문 `expireOrder`. **구현**: `GET /api/v1/internal/jobs/expire-orders`(Bearer `CRON_SECRET`), 읽기 전용 후보 조회 + 주문별 `expireOrder`(DATABASE §19.17) |
| 결제 확인·재조회 | 1분 | CONFIRMING 3분 경과 → UNKNOWN(Tx3), UNKNOWN 재조회, 경보 |
| READY 정리 | 1분 | `checkout_expires_at` 경과 READY → CANCELED |
| 인증 정리 | 5분 | 만료 인증·세션 상태 전이 |
| 환불 검증 | 5분 | `VERIFYING` 재검증, 장기화 review case |
| Webhook 처리·재처리 | 1분(수신 직후 즉시 실행도 허용) | 저장된 `RECEIVED`/`FAILED`/lease 만료 이벤트를 결제 조회 API로 확인 후 반영(§6.6) |
| NICE 토큰 갱신 | 만료 전 | 공유 토큰 캐시의 접근토큰을 24시간 만료 전에 갱신 |
| Outbox worker | 1분 | Sheets 전송(P1) |
| 정합성 검사 | 1시간 | quota 카운터 vs 파생 값, SOLD 소유·유효 티켓 일치 |
| PG 대사 | 1일 | PG 승인·취소 내역 vs DB(미기록 환불, 미매칭 승인) |

작업은 중복 실행돼도 안전해야 한다(행 단위 claim, `SKIP LOCKED`, 상태 조건부 갱신). 주기는 호스팅 스케줄러 제약 확인 후 확정[E-007]. 1분 주기를 지원하지 않는 플랜이면 외부 스케줄러 또는 별도 worker가 필요하다.

## 9. 환경/배포

`local`, `test/staging`, `production`을 분리하고 서로 다른 DB·credential 사용. 운영 secret(PG 키, 인증사 키, HMAC 키, 암호화 키)은 secret manager.

| 환경 | PaymentProvider | IdentityProvider | 외부 접속 호스트(원문) | 비고 |
|---|---|---|---|---|
| local | MOCK 또는 SANDBOX(토스 `test_` 키) | MOCK | `api.tosspayments.com`(sandbox 사용 시) | 개발자 개인 테스트 키 |
| test(CI) | MOCK | MOCK | 없음 | 외부 호출 금지 |
| staging | SANDBOX(토스 `test_` 키) | NICE 실인증만(계약·IP 등록 후, Q-019). **Mock 금지(A-024)** | `api.tosspayments.com`, `auth.niceid.co.kr`, `nice.checkplus.co.kr` | 카드사 심사용 공개 사이트로도 쓸 수 있음(E-008) |
| production | LIVE(`live_` 키) | LIVE(NICE) | 위와 같음 + NICE 등록 Outbound IP | Mock 기동 불가(§6.5) |

- **NICE Outbound IP 등록이 선행 조건**이다(원문). 호스팅에서 고정 출구 IP를 제공하지 못하면 NICE 호출만 고정 IP 프록시를 거치게 하는 방안을 검토한다(Q-020, 미확인).
- 토스 카드사 심사는 **실제 판매 사이트에서 테스트 키로 결제창이 연동된 상태**를 확인한다(원문). 따라서 공개 접근 가능한 사이트(상품 페이지·결제창 동작)를 심사 전에 배포해야 한다. migration은 `migrate deploy`로만 적용하며 배포 전 staging에서 검증하고 스키마 계약 테스트를 통과해야 한다. 서버리스 커넥션 풀링(트랜잭션 모드)과 interactive transaction·row lock 호환성, region latency, 함수 timeout을 확인한다. 예상 최대 동시 접속을 정의하고 부하 테스트를 수행한다(TEST LOAD-*). 운영 배포 전 백업·복구 리허설.

## 10. 보안·관측·복구

- HTTPS, `__Host-` 쿠키(HttpOnly·Secure·SameSite=Lax/관리자 Strict), CSRF(Origin + 토큰), XSS, SQL injection(parameterized query), CORS allowlist.
- 브라우저 바인딩: 인증 세션·접근 세션·Idempotency가 바인딩과 묶여 다른 브라우저에서 재사용 불가.
- 외부 복귀 경로는 쿠키 비의존, 업체 거래 식별자의 단일 사용 상태 검증(nonce는 보존 확인 시 추가) + provider 재조회, 303 이동. `returnUrl`은 서버 결정.
- PG webhook: 서명 검증(보안 키), eventId dedupe, 10초 내 응답, payload 불신·조회 기반 비동기 반영(§6.6).
- Provider 단계: production에서 Mock 기동 불가, 테스트 키 기동 불가(§6.5). **Mock 인증은 실제 판매에 사용하지 않는다**(D-013).
- 비밀값: 고정 비밀값은 Secret 관리 체계만, DB에는 거래별 임시 문맥만(§6.7).
- Rate limit: 공유 저장소 기반(서버리스 메모리 금지).
- 로그에 전화번호·토큰·인증 원문·카드정보 저장 금지(마스킹).
- 추적: correlation ID, 주문번호, `merchant_payment_ref`, PG 거래 ID, webhook ID, outbox ID, review case ID.
- 알림: UNKNOWN 장기화, `REVIEW_REQUIRED`, `review_cases` CRITICAL, webhook 실패·미매칭, outbox DEAD, quota 불일치, DB 오류, 작업 중단.
- DB 직접 수정 금지. 관리자 action과 감사 로그로 복구.

## 11. 단계 범위

- **Phase 1:** 본인인증 선행(NICE), 공연/회차/좌석, 동일인 4석·활성 주문 1건, 7분 점유·취소 후 재예매, 카드·토스페이·네이버페이(D-011, 카카오페이 추후 검토, 페이코 제외), 결제 확인 3분 보호·UNKNOWN 해소, webhook, 모바일 확인서, 조회, 최소 관리자, review case, 수동 환불 요청·검증 기록, Sheets mirror.
- **Phase 2:** 관리자 고도화, 관리자 수동 판매(한도 적용 여부 Q-010), PG 취소 API 기반 환불, SMS, QR 티켓 관리.
- **Phase 3:** QR 스캔, 중복 입장 방지, 현장 예외 및 리허설.

## 12. 미결정

`DECISIONS.md` §3, §4, `PROVIDERS.md`: 동일인 식별값 제공 조건, NICE 측 세션 제약, DB/호스팅 상품, 스케줄러, rate limit·토큰 캐시 저장소, NICE 고정 Outbound IP(Q-020), 통합결제창 간편결제 노출(Q-021), 판매 개시 최소 결제수단 기준(Q-018), 스테이징 NICE 실인증(Q-019), 공연장/SVG, 파일 저장소, SMS, 개인정보 보관기간·암호화, 환불 좌석 재판매 정책.

## 13. 변경 이력

| 버전 | 일자 | 변경 내용 |
|---|---|---|
| 1.0 | 2026-11-13 | 개발 전달 기준안. 원문: `docs/archive/v1.0/ARCHITECTURE` |
| 1.1 | 2026-11-14 | 파일명 `ARCHITECTURE.md`로 정정. 인증 선행 흐름(시퀀스 다이어그램), identity 모듈, 7분 점유와 3분 결제 확인 보호 구분, Tx1/confirm/Tx2/Tx3 상태 전이와 안전성 근거, UNKNOWN 해소 장치, Provider adapter 인터페이스와 mock 장애 주입 요건, 전역 잠금 순서, 백그라운드 작업 목록, 호스팅 확인 항목, 보안(바인딩·복귀 경로·rate limit 저장소) 추가 |
| 1.2 | 2026-11-15 | 토스페이먼츠(결제창 API 개별 연동)·NICE아이디(통합인증) 확정. §6 Provider 인터페이스를 원문 기준 최종안으로 교체(정규화 원칙, NICE 결과 요청·복호화, 토스 confirm·orderId 조회·웹훅 서명), Mock 범위, Provider 단계(MOCK/SANDBOX/LIVE)와 fail-closed 기동 검사, Mock 빌드 제거 비교, 웹훅 처리 구조, 비밀값·거래 문맥 분리. §5.2a confirm timeout과 3분 보호 관계. §8 웹훅 처리·NICE 토큰 갱신 작업. §9 환경별 provider 매트릭스, NICE Outbound IP, 카드사 심사용 공개 사이트. 이전 원문: `docs/archive/v1.1/ARCHITECTURE.md` |
| 1.2.4 | 2026-11-17 | §6 결제 adapter 출력에 PG 결제수단 원문 `methodRaw` 추가(`DATABASE.md` §7.1, A-039). 구조·책임은 변경 없음 |
| 1.2.5 | 2026-11-26 | §8 hold 만료 작업 구현 표기. 설계는 변경 없음 |
| 1.2.6 | 2026-11-27 | §6.2를 결제창형 결제(D-010 변경) 기준으로 교체: 브라우저 SDK·서버 책임 분리, `confirm`·`getPaymentByKey` 계약과 결과 의미, orderId 조회 불가에 따른 복구 경로, 웹훅 검증 보류(E-012) |
| 1.2.7 | 2026-11-27 | §1 PG 행·§5 confirm 재시도 절에 D-010 변경(결제창형) 대체 표시, §6.2 `merchantId`(mId) 반영. 설계 원칙은 변경 없음 |
| 1.2.8 | 2026-11-27 | §5.4 신설: 결제 상태 기계의 도메인 책임(순수 함수, 전이 표·정합성·사용자 행동 보호·Tx1/Tx3/실패/승인 판정, 추론 규칙 표시). 설계 원칙은 변경 없음 |
| 1.2.9 | 2026-11-27 | §5.4에 A-055(복귀 금액 불일치 NO_CHANGE)·A-056(늦은 승인 EXCESS + REVIEW_REQUIRED, hold 보호)과 좌석 표시·review case 영속화의 남은 공백 반영 |
| 1.2.10 | 2026-11-28 | §5.4에 Tx1·Tx3 DB 트랜잭션(Step 6 단위 3a: 잠금 순서·판정 시각·거부 시 무변경·좌석 잠금 근거·`expireOrder` 경합) 추가, §6.2 paymentKey 선기록 요구를 구현됨으로 표기. 설계 원칙은 변경 없음 |
| 1.2.11 | 2026-11-28 | §5.4에 Tx2 EXCESS 정산(Step 6 단위 3b: 세 경로·fail-closed 판정·사안 행 규칙·거부 범위·outbox 미기록 영향) 추가. 설계 원칙은 변경 없음 |
| 1.2.12 | 2026-11-28 | §5.4 Tx2 EXCESS에 `ADDITIONAL_EXCESS` 경로(추가 늦은 승인, 주문 유지)와 진행 중 결제 승인의 정상 경로 책임 명시. 설계 원칙은 변경 없음 |
| 1.2.13 | 2026-11-28 | §5.4·§6.2: 기대 MID 허용 목록(`TOSS_EXPECTED_MIDS`)·증거 누락 사안·수단 불일치·사안 severity 규칙·outbox(Step 6 단위 3c Checkpoint A). 설계 원칙은 변경 없음 |
| 1.2.14 | 2026-11-28 | §5.4 Tx2 정상 판매(Step 6 단위 3c Checkpoint B: 판정표·잠금 순서·원자성·멱등, `applyApproval`), EXCESS outbox 문단 대체 표시. 설계 원칙은 변경 없음 |
| 1.2.15 | 2026-11-29 | §5.4 Unit 3d(MID 불일치 검토, 사안 전부 CRITICAL, 기록 불가 승인의 `PENDING` 보호, `REVIEW_IN_FLIGHT`, 판매/EXCESS 경계), §6.5 키 표를 결제창형 `gck`/`gsk`와 E-012 production 차단으로 정정. 설계 원칙은 변경 없음 |
