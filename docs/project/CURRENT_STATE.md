# NAZIR — CURRENT STATE

> 기준일: 2026-11-29  
> 세션이 바뀌어도 프로젝트의 실제 구현 위치와 미통합 상태를 혼동하지 않기 위한 공통 현황판.  
> **이 문서는 상태 요약이며 정책·DB·API·아키텍처의 정본이 아니다.** 세부 규칙은 아래 연결된 원본 문서를 따른다.

## 1. 현재 기준점

| 영역 | 브랜치 | 기준 커밋 | 상태 |
|---|---|---|---|
| main | main | e43d74a | Step 2 기준 |
| 프론트·백엔드 통합 | claude/nazir-integration | eb18d840c43299422b4e8dd10d931ef6cb24ceaa (Step 5 merge) | 프론트 UI + 백엔드 Step 3·4·5 코드 통합. 로컬·원격 HEAD 일치, 작업 트리 clean |
| 최신 백엔드 | claude/pensive-allen-5djvof | 8b27bb345b86d0bba90da46c7ee9f8328ba6588f | Step 5 주문 생애주기 구현. 통합 브랜치에 병합 완료(eb18d84) |
| 결제(Step 6) | claude/nazir-step6-payments | 555f8debc9db6226f589f55d41267484b3e3775a (병합 기준 SHA) | 결제 기초 계층. 2026-11-29 통합 브랜치에 로컬 병합(push 전). 이후 원격 커밋은 미포함 |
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
| 6 | 결제·Toss·Webhook·티켓 발급 | **부분 구현(통합 브랜치 로컬 커밋, push 전).** 구현: Provider 계약·Mock·토스 HTTP adapter(`gsk`), 상태 기계, Tx1·Tx3·Tx2(판매·EXCESS)·실패 반영, 결제수단 설정·시작 시점 스냅샷(A-030), 결제 시작 API, **success/fail 복귀 Route·confirm 연결·바인딩 검증·결제 상태 조회 API(1차-B)**, **Recovery Worker(`/api/v1/internal/jobs/payment-recovery`, 일정 미등록), 결제 시작 rate limit(DRAFT 수치), local/test Mock 결제창, 실패 복귀 쿠키 조건**, 거래 대사 독립 모듈(초안 테이블 `docs/drafts/`, 공통 스키마 미반영·Route 없음), 웹훅 운영 설정 모듈(기동 검사 미연결). 미구현: 웹훅 수신(E-012 미해결), 프론트 SDK 연동(프론트 세션), 실제 결제 인증이 필요한 Sandbox 항목, 환불(Step 8) |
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
| Q-038 | **확정(A-057, 2026-11-28).** Production: Pro 업그레이드 후 Vercel Schedules 1분·`requestMethod: "GET"`(업그레이드 전 비활성). Preview: 상시 반복 미확정, 검증 기간에만 `vercel schedules enable --git-branch … --for …`. `CRON_SECRET` 환경별 분리·staging/production 기동 필수. `vercel.json`·기동 검사 코드 미구현 | 후속 구현(코드·`vercel.json`) 및 사용자 조치(Pro 업그레이드·환경변수) 필요. 카운터 정리는 별도 결정 |
| M8 / DB Pool | Neon Pooler·Vercel 인스턴스 한도에 맞춘 운영 수치 미확정. staging/production은 시작 시 `NAZIR_DB_POOL_MAX`·`NAZIR_DB_CONNECTION_TIMEOUT_MS`·`NAZIR_DB_IDLE_TIMEOUT_MS`·`NAZIR_DB_STATEMENT_TIMEOUT_MS`·`NAZIR_DB_LOCK_TIMEOUT_MS`·`NAZIR_DB_TX_MAX_WAIT_MS`·`NAZIR_DB_TX_TIMEOUT_MS` 7개를 요구(미설정 시 기동 거부) | Preview 기동 전 사용자 준비 필요. 실환경 확인 전 Production 준비 완료 금지 |
| Step 5 migration | `20261128120000_seat_hold_invariants`, `20261129120000_order_number_sequence` 2개가 통합 브랜치에 추가됨. Preview·운영 DB 미적용 | 별도 사용자 승인 후 적용 |
| Step 6 migration·설정 | migration `20261130120000_approval_evidence_incomplete_case`(review case 유형 `APPROVAL_EVIDENCE_INCOMPLETE` 추가) — Preview·운영 DB 미적용. `TOSS_EXPECTED_MIDS`(토스 mId 허용 목록): staging/production에서 `PAYMENT_PROVIDER=toss`이면 필수(미설정 시 기동 거부) | 각각 별도 승인·사용자 조치 |
| E-012 | 결제창형 MID의 웹훅 서명 키 발급 여부 미확인 | 확인 전 웹훅 미구현, 웹훅을 승인 근거로 쓰지 않음 |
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
| 결제(A3-4·A3-5 결제 단계) | Step 6 서버 계층(Tx1·Tx2·Tx3)은 있으나 결제 시작·복귀·상태 조회 API와 프론트 연결 없음 — 개발용 서버 액션 유지 |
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
- Q-038은 확정(A-057)되었으나 구현·적용은 미완료: `vercel.json` `schedules` 작성, staging/production `CRON_SECRET` 기동 필수 검사 구현(각각 별도 승인).
- Step 6 남은 작업: 결제 시작 API(Q-011 결정 필요), 토스 HTTP adapter·Sandbox(SBX-*), 복귀 Route와 PG confirm 연결, 재조회·Recovery 작업(Q-003, 실행 방식은 A-057), 웹훅(E-012), 결제 상태 조회 API, 프론트 연동. Preview 준비에 `TOSS_EXPECTED_MIDS`와 migration `20261130…` 추가.
- Vercel Pro 업그레이드 및 Production 일정 활성화(사용자 조치, 업그레이드 전 비활성), Production·Preview `CRON_SECRET` 등록(환경별 별도 값). Vercel 프로젝트의 실제 Production 환경변수 상태는 미확인.
- Preview 상시 15분 반복 실행 지원 여부는 미확정(공식 문서 근거 없음). Preview 일정은 검증 기간에만 기간 한정 활성화.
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
