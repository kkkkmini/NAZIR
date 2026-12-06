# NAZIR — Track A-2: 관리자 프론트엔드 (Batch 0–2 + 1차 사용자 검수 준비)

작성 2026-12-03 KST · 담당 Track A-2(관리자 UI) · 상태: **Batch 0–2 구현·검증 완료 + 1차 사용자 검수 준비(데모·배치도·UI 개선, §11) 완료, 통합 전(Track F 검토 대기)**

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


## 11. 1차 사용자 검수 준비 (2026-12-04)

목표: 총괄이 관리자 콘솔을 직접 써 보고 디자인 피드백을 줄 수 있는 상태. 기존 백엔드·DB 스키마·고객 화면·공통 운영 설정은 바꾸지 않았고, A-1 브랜치는 병합하지 않았다.

### 11.1 구조 — 실서버 콘솔과 데모의 분리

| | 실서버 콘솔 `/admin/**` | 데모 `/admin/demo/**` |
|---|---|---|
| 데이터 | 관리자 API(`adminApi()`, 서버 인증·CSRF·권한·감사) | 브라우저 탭 메모리의 합성 데이터(`components/admin/demo/`) — 네트워크 호출 0, 저장소·DB 기록 없음, 새로고침하면 초기화 |
| 인증 | 기존 로그인·MFA·세션 가드 그대로(변경 없음) | 로그인 없음. 관리자 API를 전혀 부르지 않으므로 인증을 우회하는 경로가 아니다. 로그인·MFA 화면은 `DEMO_UNSUPPORTED`로 막힘 |
| 화면 | 같은 화면 컴포넌트 | 같은 화면 컴포넌트(데이터 어댑터만 다름) |
| 열림 조건 | 기존 환경 규칙(운영에선 API 503) | `demo/gate.ts`: `VERCEL_ENV=production` → 항상 닫힘, `NAZIR_ADMIN_DEMO=off` → 닫힘, `VERCEL_ENV=preview` → 열림, 그 밖에는 `NAZIR_RUNTIME_ENV=local|test`만 |

- 데이터 어댑터: `api/context.tsx`의 `AdminEnv{mode, base, api, insights}`. 기본값은 실서버(`mode:"live"`, `insights:null`). 데모 레이아웃만 `AdminEnvProvider`로 데모 API를 넣는다. 실서버 화면 코드에는 데모 분기·가짜 성공이 없다.
- 링크·이동: `ui/link.tsx`(`AdminLink`, `useAdminRouter`)가 `/admin/…`를 현재 환경 접두사로 바꾼다(실서버는 그대로).
- 게이트 2중: 빌드 시점(닫힌 빌드는 경로 전체를 404로 미리 렌더링) + 요청 시점(`connection()` 뒤 재확인, 통과한 경우에만 데모 콘솔 모듈을 동적 import).
- 확인한 사실(로컬 `next start`): `VERCEL_ENV=production` 빌드·실행에서 `/admin/demo/**`는 404 본문(`NEXT_HTTP_ERROR_FALLBACK;404`)만 내려가고 데모 콘솔은 렌더링되지 않는다. 실서버 화면(`/admin`, `/admin/orders`, `/admin/login`)은 데모 청크를 참조하지 않는다. **주의**: 상위 `/admin` 레이아웃의 부분 사전 렌더링(PPR) 재개 때문에 `next start`에서는 HTTP 상태가 200으로 나간다(사전 렌더 메타는 `status: 404`). 데모 경로의 클라이언트 청크 파일 자체는 빌드 산출물에 남는다(합성 데이터·UI 코드만, 비밀 없음).
- 데모 접근 보호: 데모는 Vercel **Preview**에서만 열린다. 이 프로젝트의 Preview는 Vercel Authentication(팀 SSO)로 보호되어 있음을 확인했다(비로그인 요청 → `vercel.com/sso-api` 302). 보호 설정은 A-2 권한 밖이라 바꾸지 않았다 — 해제·공유 링크 발급은 프로젝트 소유자 판단(CM-03).

### 11.2 검수 데이터(합성, 미승인 값)

창작 뮤지컬 나지르 · 루미나아트홀 · 200석(번호 좌석) · 전석 40,000원 · 6회차 2027-02-12 16:00/20:00, 02-13 15:00/19:00, 02-14 15:00/19:00. 생성 `demo/data.ts`(시드 고정, 결정적).

- 좌석: 일반 판매 후보 171석 + 예비 사석 29석(Track B 워크북 기본 시트 회색 좌석, `reserve-plan.generated.ts`). 보조석 16석은 좌석 데이터에 없음(판매 대상 제외).
- 회차별 판매: 1회 163(점유 2, 매진 임박) · 2회 121(점유 3 + 결제 확인 중 2, 차단 2) · 3회 146(차단 2) · 4회 171 + 예비 사석 4석 개방(잔여 4, 매진 임박) · 5회 92(점유 4) · 6회 67.
- 주문: 결제 완료, 결제 대기(점유 중), 결제 결과 미확인, 취소·만료 14건, 확인 필요(늦은 승인), 초과 결제 2건.
- 환불: 요청(접수 전), 요청+접수(좌석 1석 부분 환불), 요청+승인, 검증 중(후보 2건 선택 필요), 검증 중(PG 취소 번호 있음), 철회, 완료(초과 결제 반환).
- 확인 필요 사안 7건, Sheets 전송 실패(DEAD) 3건, 감사 로그, 모니터링(결제 복구 결과).
- 개인정보처럼 보이지 않게: 주문번호 `DEMO-…`, 연락처 `010-0000-xxxx`, 티켓 `T-DEMO-…`, ID는 `d`로 시작하는 UUID 형식, 이름은 서버와 같은 규칙으로 마스킹.
- 데모에서만 있는 것: 좌석 `reserve` 표시(예비 사석 구분), 매출·환불 집계(`insights`, BE-08 요청 형태와 같음). 실서버 화면은 서버가 구분하지 않는 예비 사석을 추정하지 않고 "판매 차단(사석 포함)"으로, 집계는 "집계 미연결"로 표시한다.

### 11.3 실제 배치도(A-1과 같은 원본)

- `venue/lumina-seats.generated.ts`: Track B `seat-inventory.workbook-draft.csv`(final_250407 기본 시트)에서 생성, 튜플 형식·값이 A-1 `src/components/seats/venue/lumina-seats.generated.ts`와 같다. `tests/unit/admin-frontend/venue.test.ts`가 CSV와 좌표까지 대조한다(200석, 키 유일, A~I열 21번 열 통로, J열 연속, A열이 무대 쪽, 회색 29석 = 예비 사석 목록).
- `venue/layout.ts`의 `bindLayout`: 서버 `seat_map_version`이 `lumina-final_250407-basic`과 정확히 같고 좌석 키가 유일·배치 안에 있을 때만 배치도를 쓴다(실패 시 닫힘 → 열·번호 목록으로 대체 표시, 위치 추정 없음). 작업 대상은 항상 서버 `session_seats.id`.
- 실서버 버전 값은 공개 `GET /api/v1/sessions/{id}/seats`의 `seatMap.version`에서 읽는다(관리자 좌석 API에 없음 → BE-18).

### 11.4 UI·UX 변경 요약

- 공통: 건너뛰기 링크, 상단바에 현재 메뉴 제목, 모바일 메뉴 버튼(aria-controls), 모달 포커스 가두기·배경 스크롤 잠금·포커스 튐 수정, 조회 시각 표시(`HH:MM:SS 기준`), 재조회 실패 시 "이전 데이터" 경고(StaleNotice)와 작업 버튼 비활성, 서버 오류 문구 정리(한글·짧은 문구만 덧붙임), 모바일 표 → 카드, 모바일 모달 → 하단 시트.
- 운영 현황: KPI(판매 티켓·예매율·결제 승인·환불 완료), 회차별 판매 진행 막대·잔여·예매율·매진 임박, 처리할 업무 큐, 긴급 사안.
- 공연·회차: 6회차 카드 비교. "매진 임박" 기준(잔여 10석 이하)은 검수용 제안값(미승인).
- 좌석 관리: 회차 탭, 상태별 집계 버튼(누르면 강조 필터), 범례, 실제 배치도(무대 위·통로·출입구·콘솔), 좌석 단일/다중 선택·열 이름으로 열 전체 선택·방향키 이동, 선택 목록·좌석 정보, 하단 고정 작업 바(판매 개방 / 차단), 개방은 확인 문구 입력, 예비 사석 개방 경고, 결과 요약(요청·변경·이미 반영·실패·미처리)과 재조회 확인 여부 표시.
- 주문: 고객 문의 순서(주문번호 → 상태 → 예매자 → 연락처 끝자리 → 회차·금액), 회차 필터. 주문 상세: 요약 헤더(회차·좌석·결제·예매자), "다음" 안내, 기술 정보(ID)는 접기, 관련 화면 바로가기.
- 환불: 다음 단계 표시·주 버튼 강조, 후보 선택 후 최신 결과 반영. 확인 필요 사안: 재조회 결과를 문장으로(JSON 노출 제거).

### 11.5 GPT 검토 지적 수정(회귀 테스트 `regressions.test.ts`)

1. 로그아웃 API 실패를 성공처럼 이동 → `performLogout`: 서버 성공 또는 401(이미 만료)만 성공, 그 외는 오류 토스트 후 화면 유지.
2. 다중 좌석 변경이 세션·권한 오류로 중단될 때 남은 좌석이 결과에서 빠짐 → `runSeatBatch`가 남은 좌석을 "미처리"로 기록, 요약에 `skipped`·`total`.
3. 환불 검증 후보 선택 뒤 이전 "후보 선택" 결과가 남음 → 선택 응답으로 결과 교체(`latestVerifyResult`).
4. 재조회 실패 시 이전 데이터가 최신처럼 보임 → `useAsync`의 `stale`·`updatedAt`, StaleNotice, 작업 버튼 비활성, 좌석 결과는 재조회 성공 시각으로 확인 여부 표시.

### 11.6 검증

- 단위 테스트: 전체 74파일 1,250건 통과(관리자 7파일 — 신규 `venue`, `demo`, `regressions`).
- lint(기존 경고 1건, 관리자 외 파일), `npm run typecheck`, `npm run build`, `npm run check:bundle` 통과.
- 로컬 E2E(Playwright, `NAZIR_RUNTIME_ENV=local` 빌드): 데모 전 화면 이동, 좌석 다중 선택·차단 확인·결과, 회차 전환, 환불 검증 후보 선택, 권한 전환(운영 담당자 → 감사 로그 차단), 모바일 메뉴·좌석·주문. 콘솔 오류 0, `/api/` 요청 0.
- 스크린샷: `a2-admin-frontend/screenshots/review-1/`(PC 1440×900, iPhone 13) + `A2-review-1-screenshots.pdf`.

### 11.7 A-1 통합 시 주의

- 중복: `venue/lumina-seats.generated.ts`, `venue/layout.ts`(바인딩 규칙)는 A-1 `src/components/seats/venue/`와 같은 원본·규칙의 복제다. 통합 때 공통 좌석 배치 모델 하나로 합치고, 관리자 화면은 그 모델 + 관리자 상태 표시(`seatView`)만 쓴다.
- 버전 문자열 `lumina-final_250407-basic`은 A-1·Track F import와 같아야 한다. 바뀌면 관리자 배치도는 자동으로 목록 표시로 내려간다(안전).
- 출입구·콘솔 표시 위치는 A-1과 같게 두었다(대략 위치).
- 예비 사석 구분은 데모 전용 필드(`AdminSeat.reserve`)다. 서버가 구분 값을 주기 전(BE-19)에는 실서버 화면에서 쓰지 않는다.
- 데모 데이터의 예비 사석 29석은 Track B authoring 값(운영 승인 전)이다.

## 12. 1차 사용자 검수 피드백 반영 · 관리자 콘솔 개편 (2026-12-04)

### 12.1 정보 구조(메뉴 4개)
| 메뉴 | 화면 | 내부 페이지(직접 URL 유지, 메뉴 강조는 상위) |
|---|---|---|
| 운영 현황 `/admin` | 공연 요약, KPI(판매 티켓·예매율·티켓 판매액·환불 완료), 긴급, 처리할 일, 판매 추이, 회차별(6) 표, 최근 예매, 서비스 상태 요약 | `/admin/shows`, `/admin/review-cases(/id)` |
| 좌석 관리 `/admin/seats` | 회차 탭, 상태별 수, 화면 맞춤 배치도(확대·축소·맞춤), 선택 막대(차단·개방+사유), 판매 좌석 → 예매자·좌석 변경 | — |
| 예매 관리 `/admin/orders` | 통합 검색·필터 → 상세(예매자·좌석·결제·환불·좌석 변경·처리 이력) | `/admin/payments(/id)`, `/admin/refunds` |
| 설정 `/admin/settings` | 탭: 관리자 계정 · 보안 설정(`/admin/settings/security`, 신규) · 작업 기록(`/admin/audit`) · Google Sheets 연동(`/admin/sheets`) · 서비스 상태(`/admin/system`) | — |

데모는 같은 경로를 `/admin/demo/…`로 갖는다(`useAdminPath`). 실서버 인증 가드·세션·CSRF는 바꾸지 않았다.

### 12.2 피드백 추적표
| ID | 요청 | 반영 | 실서버 | 데모 | 테스트 | 백엔드 의존 |
|---|---|---|---|---|---|---|
| R01 | 이름·전화 검색 | 통합 검색창 | 예매번호만(안내) | 전체 검색 | ops.test, E2E | BE-20 |
| R02 | 결제 검색 | 예매 관리로 통합(결제는 상세) | 기존 결제 목록 내부 페이지 | 통합 | E2E | BE-20 |
| R03 | 주/초과결제 용어 제거 | "결제"·"중복 결제"만, 예외만 강조 | 상세 기존 | 반영 | E2E(중복 결제) | BE-22 |
| R04 | 주문·결제 통합 | 예매 관리 | 메뉴 통합 | 반영 | E2E | BE-20·22 |
| R05 | 전체 이름·연락처 | 데모만 전체 | 서버 마스킹 유지 | 전체 | E2E | BE-21, D-02 |
| R06 | 환불 단순화 | 3단계 직접 환불 | 기존 수동 흐름 | 반영 | ops.test, E2E | BE-23·24, D-01·04 |
| R07 | Sheets 명단 중심 | 상태·건수·실패·재전송 | 실패 목록·재전송 | 반영 | E2E | BE-31 |
| R08 | 작업 기록 이름 | 관리자 이름 | "이름 확인 불가"+ID | 반영 | E2E | BE-16·29 |
| R09 | 작업 기록 통합 검색 | 검색창 하나 | 기존 필터 | 반영 | E2E | BE-29 |
| R10 | 서비스 상태 → 설정 | 설정 탭 | 원자료(정상 판정 안 함) | 4단계 상태 | E2E | BE-30 |
| R11 | 무대 위치 | 사진 기반 10~30열 | 반영 | 반영 | ops.test, E2E | BE-26, A1-REQ-01 |
| R12 | 좌석 보기 버튼 대비 | `.adm a.adm-btn-primary` 흰 글자 | 반영 | 반영 | E2E(computed color) | — |
| R13 | 차단·개방·이동 사유 | 사유 필수 | 사유 미전송(안내) | 필수 | ops.test, E2E | BE-27 |
| R14 | 판매 좌석 이동 | 같은 회차·가격 | 미제공 | 반영 | ops.test, E2E | BE-25 |
| R15 | 화면 맞춤·모바일 확대 | ResizeObserver 맞춤, 확대·팬·맞춤 | 반영 | 반영 | E2E 1440·1280·390 | — |
| R16 | 메뉴 4개 | 반영 | 반영 | 반영 | ops.test, E2E | — |

### 12.3 실서버·데모 기능 표
| 기능 | 실서버 콘솔 | 데모 |
|---|---|---|
| 금액 KPI | 집계 미연결(숫자 만들지 않음) | 합성 집계 |
| 예매율 | 공개 카탈로그 정확 집계(분모: 판매 개방 좌석) | 같은 정의 |
| 이름·전화 검색 | 없음 | 있음 |
| 개인정보 | 마스킹 + 최고 관리자 항목별 열람 | 전체(가상 인물) |
| 환불 | 요청→접수→승인→PG 기록→검증 | 직접 처리, 가상 수수료 |
| 좌석 사유 | 서버 미지원(전송 안 함) | 필수 |
| 좌석 이동 | 없음 | 있음 |
| 관리자 목록 | 미지원 안내 | 데모 계정 |
| 서비스 상태 | 모니터링 원자료 | 정상·확인 필요·장애·확인 불가 |

구현: 계약 `api/ops.ts`, 데모 구현 `demo/ops.ts`, 상태 매핑 `model/booking.ts`. 실서버 `AdminEnv.ops === null`이면 각 화면이 기존 컴포넌트(Live*)를 렌더링한다.

### 12.4 운영 정의
- 예매율 = 판매 티켓 ÷ 판매 개방 좌석(판매+결제 중+판매 가능; 개방한 예비 사석 포함, 미개방 예비 사석·운영 차단 제외).
- 티켓 판매액 = 유효 티켓 가격 합. 결제 승인 합계(중복 결제 포함)·환불 완료와 따로 표시, **정산 금액이 아님**.
- 처리할 일은 한 건을 한 곳에만 센다(결제 확인·중복 결제·환불·Sheets로 분류된 사안은 '기타'에서 제외).

### 12.5 데모 404 수정
`/admin` 루트 레이아웃의 요청 시점 표시(`connection()` Suspense) 때문에 닫힌 빌드의 `/admin/demo`가 "HTTP 200 + 404 본문"이었다. 표시를 `(console)` 레이아웃·로그인 페이지로 옮겼다(`shell/request-time.tsx`). 검증(로컬 `VERCEL_ENV=production` 빌드): `/admin/demo`·`/admin/demo/orders`·`/admin/demo/orders/x` → **HTTP 404**, 응답에 데모 모듈 참조 0; `/admin`·`/admin/login`·`/admin/orders`·`/admin/settings/security` → 200 `Cache-Control: private, no-cache, no-store`. 운영 배포에서의 재확인은 다음 운영 배포 뒤 필요.

### 12.6 A-1 통합 시 주의
- 배치 좌표 원본은 A-1과 같다. 무대 위치는 A-2만 수정(A1-REQ-01). 공용화 시 `VenueLayout.stage`를 함께 옮길 것.
- A-1 코드는 수정하지 않았다.

### 12.7 검증(2026-12-04)
- typecheck·lint 통과, 관리자 단위 테스트 72개(신규 ops.test 15개) 통과.
- 닫힌 빌드·열린 빌드 모두 성공. Playwright E2E(로컬 데모 빌드) 46/46: 1440·1280·390에서 메뉴, 200석 표시, 가로 스크롤 없음, 무대가 A1~A16을 덮음, 측면 패널 비겹침, 좌석 변경, 차단 사유 필수, 이름 검색, 직접 환불 반영, 중복 결제 필터, 설정 탭 5개, 작업 기록 이름 검색, 버튼 흰 글자, 모바일 확대·팬·맞춤, 콘솔 오류 0, 데모의 API·외부 요청 0.
