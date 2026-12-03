# NAZIR — Track A-2: 관리자 프론트엔드 (Batch 0–2)

작성 2026-12-03 KST · 담당 Track A-2(관리자 UI) · 상태: **Batch 0–2 구현·검증 완료, 통합 전(Track F 검토 대기)**

이 문서는 A-2 작업의 단일 기준 문서다. 다른 세션은 이 문서와 [A2_TO_F_BACKEND_REQUESTS.md](./A2_TO_F_BACKEND_REQUESTS.md)만 읽고 이어서 작업할 수 있어야 한다.

## 1. 기준선과 브랜치

| 항목 | 값 |
|---|---|
| 기준 커밋 | `188cd74fbe1f49ff730d0774e2c65962605f34c8` (`claude/nazir-integration` HEAD, CI run 46897212666 성공 — 작업 시작 시 재확인) |
| 작업 브랜치 | `claude/nazir-admin-frontend-l6iztz` (세션 지정 이름. 지시서의 `claude/nazir-admin-frontend`에 해당) |
| 통합 | `claude/nazir-integration`·`main`에 push·merge하지 않음. PR 미생성. 통합은 Track F 판단 |
| 최종 커밋 | 브랜치 HEAD 참조(이 문서를 포함한 커밋) |

## 2. 작업 범위와 변경 파일

수정은 허용 범위 안에서만 했다. 고객 화면, 전역 CSS·루트 레이아웃, 백엔드 API, DB 스키마·마이그레이션, 운영 환경 설정, 기존 테스트 기준은 **변경하지 않았다.**

| 경로 | 내용 |
|---|---|
| `src/app/admin/layout.tsx`, `admin.css` | 관리자 전용 루트(`.adm` 범위 디자인 시스템), robots noindex·no-referrer 메타, 요청 시점 렌더링(아래 §6) |
| `src/app/admin/login/page.tsx` | 로그인 |
| `src/app/admin/(console)/**` | 콘솔 레이아웃 + 14개 화면 라우트(각각 `<Suspense>` 래핑 — cacheComponents 요구) |
| `src/components/admin/api/` | API 클라이언트(`client.ts`), 엔드포인트(`endpoints.ts`, 실제 라우트와 1:1), 응답 타입(`types.ts`) |
| `src/components/admin/model/` | 순수 함수: 표시 형식·KST·금액, 라벨, 권한 미러, 환불 규칙(Phase 1), 좌석 규칙, 오류 문구 |
| `src/components/admin/ui/` | 공통 UI(배지, 표 상태, 페이지네이션, 모달·확인, 토스트, 사유 입력), 훅(`useAsync`, `useMutation`), URL 쿼리 상태 |
| `src/components/admin/{shell,auth,dashboard,orders,payments,refunds,review,seats,shows,system,audit,settings}/` | 화면 컴포넌트 |
| `tests/unit/admin-frontend/*.test.ts` | 단위 테스트 4개 파일 29건 |
| `docs/project/tracks/A2_*.md`, `a2-admin-frontend/` | 이 문서, 백엔드 요청서, 스크린샷, 검증 로그·스크립트 |

## 3. 화면 목록 · 권한 · 실제 API 매핑

관리자 API 28개 라우트(`src/app/api/v1/admin/**`) **전부**를 화면에서 사용한다. 서버에 없는 API는 만들거나 호출하지 않는다.

| 메뉴 / 경로 | 기능 | 사용 API | 권한(서버 기준) |
|---|---|---|---|
| 로그인 `/admin/login` | 이메일·비밀번호·(등록 계정) 6자리 MFA, 만료·로그아웃·MFA 등록 후 안내, `next` 복귀(오픈 리다이렉트 차단) | `POST auth/login`, `GET /bootstrap` | — |
| 운영 현황 `/admin` | 상태별 작업 대기열 건수(최대 100건 정확, 초과 시 "100건 이상"), 긴급 미처리 사안 | `GET review-cases`, `payments`, `orders`, `refunds`, `outbox` | READ (Sheets 카드는 OUTBOX_RETRY) |
| 확인 필요 사안 `/admin/review-cases`, `/[id]` | 상태·중요도 필터, 메타데이터 상세, 정보성 사안 확인 종료, UNKNOWN 결제 재조회 | `GET review-cases`, `GET review-cases/{id}`, `POST review-cases/{id}/actions` (ACKNOWLEDGE·REQUERY만) | REVIEW_GENERAL / PAYMENT_REQUERY |
| 공연·회차 `/admin/shows` | 공연별 회차·좌석 수(조회 전용) | 공개 `GET /shows`, `GET /shows/{id}/sessions` | (공개 API) |
| 좌석 관리 `/admin/seats?session=` | 공연→회차 선택 또는 회차 ID 입력, 실제 좌석(구역·열·번호) 격자, 상태별 수, 다중 선택(최대 50) 차단·해제, 좌석별 결과, 재조회 | `GET sessions/{id}/seats`, `POST session-seats/{id}/block`, `/unblock` | SEAT_BLOCK / SEAT_UNBLOCK |
| 주문 관리 `/admin/orders`, `/[id]` | 주문번호(정확 일치)·상태·회차 필터, 상세(좌석·티켓, 결제, 환불, 상태 이력), 마스킹 기본, 원문 열람(사유) | `GET orders`, `GET orders/{id}`, `POST orders/{id}/pii-reveal` | READ / PII_REVEAL(최고 관리자·MFA 세션) |
| 결제 관리 `/admin/payments`, `/[id]` | 상태·역할·주문 필터, 상세(금액·이력·연결 사안). 수동 승인 기능 없음 | `GET payments`, `GET payments/{id}`, `GET review-cases?orderId=` | READ |
| 환불 관리 `/admin/refunds` + 주문 상세 | 목록, 환불 요청(좌석/초과 결제), 접수·미사용 확인, 승인, PG 실행 기록, 검증(후보 선택), 철회 | `GET refunds`, `POST orders/{id}/refunds`(Idempotency-Key), `POST refunds/{id}/intake`, `/approve`, `/pg-executed`, `/verify`, `/withdraw`, `GET audit-logs?targetId=`(단계 확인) | REFUND_REQUEST(접수는 MFA 세션) / REFUND_APPROVE / REFUND_RECORD / REFUND_VERIFY / REFUND_WITHDRAW |
| 시스템 상태 `/admin/system` | 예약 작업 실행, 알림 기록(발송 채널 미연결 명시), PG 대사 보고서 | `GET monitoring` | READ + MFA 세션 |
| Sheets 연동 `/admin/sheets` | DEAD 이벤트 목록, 사유 입력 재전송(형식 오류 이벤트는 불가 표시) | `GET outbox?status=DEAD`, `POST outbox/{id}/retry` | OUTBOX_RETRY |
| 감사 로그 `/admin/audit` | 작업·관리자·대상 필터, 메타데이터만 | `GET audit-logs` | AUDIT_READ(최고 관리자) |
| 관리자 설정 `/admin/settings` | 내 계정, MFA 등록·교체(비밀값은 메모리·1회 표시), 계정 제어(세션 종료·비활성화) | `GET me`, `POST auth/mfa/begin`, `/finish`, `POST accounts/{id}/control`, `POST auth/logout` | 본인 / ADMIN_MANAGE(최고 관리자·MFA 세션) |

권한 표시는 `model/permissions.ts`(서버 `adminCan` 미러, 단위 테스트로 18개 권한 × 2개 역할 일치 확인)로 버튼 노출만 결정한다. **실제 허용 여부는 매 요청 서버가 판단**하며, 서버 403·401은 그대로 화면에 안내한다.

Batch 3 이후 기능(공연·회차 등록, 가격·판매 상태 변경, 결제수단 설정, 관리자 계정 목록·생성·역할 변경, 매출 통계, QR 입장)은 메뉴나 버튼을 만들지 않고 해당 화면에 "관리자 API 없음" 안내만 둔다.

## 4. 환불 화면(Phase 1)

- 흐름: 요청 기록 → (좌석 환불) 접수·미사용 확인 → 최고 관리자 승인 → **[외부] 토스 상점관리자에서 실제 취소** → 콘솔에 PG 실행 기록 → 서버 PG 조회로 검증. 콘솔은 PG 취소를 실행하지 않는다는 점을 목록·상세·확인 모달에 명시했다.
- 좌석 환불 금액은 좌석 가격 전액(운영자 입력 없음), 최대 10좌석, 발권(ISSUED) 좌석만. 차등 수수료·당일 제한·계좌이체 등 향후 정책은 적용하지 않았다.
- 환불 요청은 다이얼로그당 Idempotency-Key 1개를 만들어 재시도에도 같은 키를 쓴다(서버 24시간 재생 보호).
- 접수·승인 여부는 읽기 API에 없어서 최고 관리자는 감사 로그(`targetId`)로 정확한 단계를 표시하고, 운영 담당자는 "확인 불가"로 표시한다(추정하지 않음). 순서 위반은 서버가 거부한다.
- PG 실행 기록은 되돌릴 수 없어 "취소 실행 완료" 문구 입력을 요구한다. 검증 결과는 PENDING(사유)/후보 선택/완료를 구분해 보여주고, 검증 전에는 고객에게 완료 안내를 하지 말라고 표시한다.

## 5. 디자인 원칙과 참고(Mobbin)

참고만 하고 복제하지 않았다. 흰색·뉴트럴, 장식 그라디언트·카드 남발 없음, 데스크톱 우선 + 모바일 열람 가능(≤860px 오프캔버스 메뉴, 표는 내부 가로 스크롤).

| 참고 | 링크 | 적용한 원칙 |
|---|---|---|
| Shopify 주문 목록 | https://mobbin.com/screens/ed22dc70-0f9f-468f-9aa9-3e3dc43cc7c0 | 표 위 필터 바 + 상태 배지 + 밀도 높은 행 |
| Shopify 필터 | https://mobbin.com/screens/eb541396-80b3-4bf4-afd1-9bbf9f16d0e3 , https://mobbin.com/screens/fb87b68d-8192-495b-913b-e103e73aa7bb , https://mobbin.com/screens/dcc58e1f-28f6-4e15-80a4-5b846c99eaa0 | 상태 칩 필터, 필터 초기화, URL에 필터 보존 |
| Stripe 거래 목록 | https://mobbin.com/screens/f706524f-2964-47a5-ba06-4fdf75779e0f | 금액 우측 정렬, 상태 칩 색 체계 |
| Stripe 결제 상세·환불 타임라인 | https://mobbin.com/screens/c3813cc0-16e8-45ef-8633-f21fe4f16652 | 본문(이력·타임라인) + 오른쪽 정보 열 2단 상세 |
| Stripe 확인 다이얼로그 | https://mobbin.com/screens/eb91bdd1-f3ea-4876-8b35-16b5a7083a19 | 대상·결과를 쓰는 확인 모달, 위험 작업 강조 |
| Linear 목록·상세·그룹 | https://mobbin.com/screens/fd1b4d88-f021-49a3-98af-4cd3a87e1d29 , https://mobbin.com/screens/f00cc4fb-4083-43fc-a0fb-703a6c4ef771 , https://mobbin.com/screens/ef923b0e-9a40-4fdd-80f2-f3aafb4f36ce | 뉴트럴 사이드바 그룹, 은은한 활성 표시 |
| SeatGeek 좌석 | https://mobbin.com/screens/6217641a-edb0-4998-bfa7-585edf89e9fd | 좌석 상태 범례·색 구분(배치는 실제 데이터 격자) |
| Klook 판매자 이벤트, Meetup 이벤트 표 | https://mobbin.com/screens/fb7dc192-c609-46c1-bb02-2cc7cb58938e , https://mobbin.com/screens/6c4c07bd-3086-4562-81e0-d03089799079 | 회차별 표 + 행 단위 이동 링크 |

좌석 배치: 공연장 SVG가 없어(E-003) 실제 좌석 데이터(구역·열·번호, `svg_seat_id`)만으로 격자를 만든다. 위치를 임의로 만들지 않는다.

## 6. 보안 구현 요약

| 요구 | 구현 |
|---|---|
| 서버 권한 준수 / 표시와 검증 구분 | 권한 미러는 표시 전용. 모든 작업은 서버 응답으로 성공 판정 후 재조회 |
| MFA 우회 금지 | MFA 세션 필요 API의 401을 `/admin/me` 재확인으로 "세션 만료"와 "MFA 세션 필요"로 구분해 안내만 함 |
| CSRF·브라우저 바인딩 | `/bootstrap` 토큰을 메모리에만 보관, POST에 `X-CSRF-Token`; CSRF 거부 시 새 토큰으로 1회만 재시도 |
| 세션 쿠키 계약 | HttpOnly `__Host-nz_admin` 그대로(JS 접근 없음), `credentials: same-origin` |
| 개인정보 | 서버 마스킹 값 기본 표시. 원문은 최고 관리자가 사유 선택 후 열람, 메모리에만 두고 60초 뒤 자동 숨김 |
| 브라우저 저장소·로그 | localStorage/sessionStorage 미사용, 비밀번호·OTP 입력값은 제출 후 비움, MFA 비밀값은 컴포넌트 상태에만 |
| 캐시 금지 | API 요청 `cache: "no-store"`(서버도 no-store). /admin HTML은 레이아웃의 요청 시점 경계(`connection()`)로 `Cache-Control: private, no-cache, no-store` — 검증함 |
| 검색엔진 수집 방지 | robots `noindex, nofollow, nocache` 메타. `X-Robots-Tag` 헤더는 공통 설정 영역이라 요청서로 넘김 |
| 주요 변경 확인 | 확인 모달(대상·결과 명시), 되돌릴 수 없는 작업은 문구 입력 |
| 이중 제출 방지 | `useMutation` ref 가드 + 버튼 비활성, 진행 중 모달 닫기 차단, 환불 Idempotency-Key |
| 만료 시 복귀 | 401 → `/admin/login?next=...&reason=expired`, `safeNextPath`로 /admin 하위만 허용 |
| 환경별 활성화 | 운영 환경의 503 `ADMIN_AUTH_UNAVAILABLE`은 "이 환경에서 비활성화" 안내만. 우회·강제 활성화 없음 |

## 7. 검증 결과

모두 이 세션에서 실제로 실행했다. 실행하지 않은 항목은 "미실행"으로 적는다.

| 검사 | 결과 |
|---|---|
| `npm run lint` | 오류 0, 경고 1(기존 `tests/contract/schema/catalog.test.ts`, 이번 변경과 무관) |
| `npm run typecheck` | 통과 |
| `npm test` (단위) | 71 파일 / 1,222 테스트 통과(신규 `tests/unit/admin-frontend` 4 파일 29건 포함) |
| `npm run test:db` (로컬 PostgreSQL 16, 비밀번호 인증) | 49 파일 / 1,015 테스트 통과. trust 인증으로 처음 돌렸을 때 "잘못된 비밀번호" 대조 테스트 2건이 환경 때문에 실패 → scram 인증으로 바꿔 전부 통과 |
| `npm run build` | 통과(관리자 15개 경로 생성) |
| `npm run check:bundle` | 통과(서버 전용 코드 클라이언트 번들 유입 없음) |
| GitHub Actions CI (작업 브랜치) | §7.3 참조 |

### 7.1 실 API 검증(로컬, 모의 아님)

- 환경: 컨테이너 안 임시 PostgreSQL 16(`nazir_dev`, localhost), `NAZIR_RUNTIME_ENV=local`, 결제·본인확인 mock, 로컬에서 새로 만든 일회용 키. `next build` + `next start`로 실제 서버 실행.
- 데이터: `prisma db seed`의 `[DEV SEED]` 공연 + 검증용 합성 데이터(`verification/scripts/local-data.ts.txt`): `[TEST]` 표시 관리자 2명(STAFF, SUPER_ADMIN, `@local.nazir.test`), 주문번호 `NZ-209912-*`(2099년 = 합성 표시) PAID 주문 3건, 정보성 사안 1건. 이 스크립트는 localhost `nazir_dev`가 아니면 즉시 중단한다. **운영·공유 DB, 실제 결제·고객 데이터에는 접근하지 않았다.**
- 브라우저 E2E(Playwright, 실제 UI → 실제 API → 실제 DB): STAFF 24/24, SUPER_ADMIN 21/21 통과. 로그: `a2-admin-frontend/verification/run-staff.txt`, `run-super.txt`.
  - 인증: 미로그인 리다이렉트·`next` 복귀, 오답 시 일반 오류, 저장소·JS 쿠키에 토큰 없음, 쿠키 삭제 후 만료 처리, 로그아웃 후 `/me` 401.
  - 권한: STAFF 감사 로그 메뉴 숨김 + 서버 403, 원문 열람 버튼 없음, 비밀번호 전용 세션의 모니터링·접수 기록 → MFA 세션 필요 안내.
  - MFA: UI로 등록(begin→finish, 세션 폐기·재로그인 안내), 코드 없이 로그인 거부, 코드로 로그인 성공, 같은 시간 창 코드 재사용 거부(재생 방지) 확인.
  - 좌석: 판매석 차단 불가(UI 비활성 + 서버 409 `SOLD`), CSRF 없는 POST 403, 확인 버튼 더블클릭 시 요청 1회, 차단 후 재조회 반영, 해제 복원.
  - 환불: STAFF 요청 기록(201, no-store) → SUPER 접수·승인·PG 실행 기록(문구 입력) → VERIFYING → 검증 시 PG 미연결로 검증 중 유지 안내.
  - 원문 열람(사유) 후 표시, 감사 로그에 열람·환불 단계·좌석·MFA 기록 표시, 정보성 사안 확인 종료(RESOLVED), 모바일(iPhone 13) 가로 넘침 없음.
  - 계정 제어: 단독 실행에서 200(대상 STAFF 세션 1~6개 종료) 확인. 전체 시나리오 안에서는 같은 관리자 이메일의 로그인 예산(10분 5회)을 로그인·MFA가 먼저 써서 서버가 429 → UI가 대기 시간과 함께 오류를 보여주고 성공으로 표시하지 않음 확인(요청서 BE-14).
  - 모든 관리자 API 응답 `Cache-Control: no-store`, /admin 페이지 응답 `private, no-cache, no-store` 확인.
- 검증 중 발견해 고친 문제: 데스크톱에서 모바일 메뉴 버튼이 보이던 CSS 우선순위, 시각 열 정렬, `REFUND_NOT_VERIFYING` 안내 문구(서버가 결제 키 누락에도 같은 코드를 씀), React 규칙(lint) 위반 4건(effect 내 setState 등).
- 모의(mock)로만 확인한 것: API 클라이언트의 CSRF 재시도·Idempotency-Key·401 구분·네트워크 오류 처리(단위 테스트, 가짜 fetch).
- 미검증: 실제 PG(토스) 취소 조회·완료 처리(로컬에 PG 연결 없음), Sheets 실제 전송 실패 이벤트(DEAD 0건 상태만 확인), 결제 재조회(REQUERY) 실행(`NAZIR_ADMIN_REQUERY_ENABLED` 미설정), Vercel Preview 배포 환경.

### 7.2 스크린샷

`docs/project/tracks/a2-admin-frontend/screenshots/` (합성 데이터만, 2배율): 로그인, 운영 현황, 주문 상세(STAFF·마스킹), 좌석 차단 후, 환불 요청(STAFF 단계 확인 불가), MFA 세션 필요 안내, 시스템 상태, PG 실행 기록 확인, 검증 중 환불, 감사 로그, 환불 목록, 모바일 주문 목록.

### 7.3 CI

작업 브랜치 push로 CI(check, db)가 실행된다. 결과는 최종 보고에 run 번호와 함께 적는다.

## 8. 결정 사항

1. 관리자 화면은 클라이언트 렌더링 + 서버 API 호출. 서버 컴포넌트에서 DB를 직접 읽지 않는다(권한·감사 경로를 API 하나로 유지).
2. 공연·회차 탐색은 관리자 API가 없어 공개 카탈로그를 쓴다(DRAFT 미표시, 회차 ID 직접 입력 보완).
3. 대시보드 건수는 상태 필터 목록 최대 100건으로만 계산(초과 시 "이상"), 매출·판매 통계는 표시하지 않는다.
4. 환불 단계는 감사 로그로만 확인하고, 볼 수 없으면 "확인 불가"로 둔다.
5. 공통 영역 변경이 필요한 항목(X-Robots-Tag 헤더 등)은 직접 고치지 않고 요청서로 넘긴다. HTML 캐시 금지는 관리자 레이아웃 안에서 해결했다.

## 9. 남은 작업과 외부 의존

- Track F: [A2_TO_F_BACKEND_REQUESTS.md](./A2_TO_F_BACKEND_REQUESTS.md)의 API가 생기면 공연·회차 관리, 판매 상태·가격, 결제수단, 관리자 계정 관리, 통계, 입장 화면(Batch 3)을 추가한다.
- 통합 후 Preview(엄격 MFA, `NAZIR_ADMIN_STRICT_MFA=true`)에서 같은 E2E 재실행, E 트랙 독립 QA.
- 공연장 SVG 확정(E-003) 시 좌석 화면을 실제 배치도로 교체.
- 실제 PG 연결 후 환불 검증 후보 선택·완료 경로 확인.

## 10. 재현 방법(다른 세션용)

1. PostgreSQL 16을 로컬에 띄우고 `nazir_dev` 생성, `.env.example` 형식으로 로컬 키를 새로 만든 env 파일 준비(`NAZIR_RUNTIME_ENV=local`, `NAZIR_ADMIN_MFA_KEY`, `NAZIR_CATALOG_SOURCE=db`). 저장소에 커밋하지 않는다.
2. `npx prisma migrate deploy && npx prisma db seed`, `LOCAL_STAFF_PW`/`LOCAL_SUPER_PW`를 정해 `verification/scripts/local-data.ts.txt`를 `.ts`로 복사해 `npx tsx local-data.ts > ids.json`(lint·typecheck 대상에서 빠지도록 저장소에는 `.txt`로 보관, 상단 import 경로는 위치에 맞게 조정).
3. `npm run build && npx next start`, `S=<ids.json이 있는 폴더의 상위>`로 `e2e-staff.js.txt`, `e2e-super.js.txt`를 `.js`로 복사해 실행. 로그인 rate limit(10분 5회)에 걸리면 로컬 DB의 `rate_limit_counters`만 비운다.
