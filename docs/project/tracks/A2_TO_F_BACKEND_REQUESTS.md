# A-2 → Track F: 관리자 화면에 필요한 백엔드·공통 영역 요청

작성 2026-12-03 KST · 요청 Track A-2 · 수신 Track F · 기준 `claude/nazir-integration` 188cd74 · 관련: [A2_ADMIN_FRONTEND.md](./A2_ADMIN_FRONTEND.md)

현재 관리자 화면은 아래 기능에 대해 **버튼·가짜 API를 만들지 않고** "관리자 API 없음" 안내만 둔다. 계약안은 제안이며 정책·권한 결정은 C·소유자, 구현은 F 판단이다. 모든 변경 API는 기존 관례(Origin·`X-CSRF-Token`, `{error:{code,message,details}}`, `Cache-Control: no-store`, 감사 로그, 사유 1–300자)를 따른다고 가정한다.

우선순위: **P0** 운영 개시(테스트 서비스) 전에 필요, **P1** 판매 개시 전, **P2** 이후.

| ID | 필요한 기능 | 현재 제약 | 제안 API 계약 | 권한 | 관련 화면 | 우선 |
|---|---|---|---|---|---|---|
| BE-01 | 관리자용 공연·회차 목록(DRAFT 포함) | 공개 카탈로그만 있어 DRAFT·판매 전 공연이 안 보임. 좌석 화면은 회차 ID 직접 입력으로 보완 | `GET /admin/shows?status=&limit&offset` → `{items:[{id,slug,title,status,venueId,salesOpensAt,salesClosesAt}],hasMore}`; `GET /admin/shows/{id}/sessions` → `{items:[{id,startsAt,endsAt,salesStatus,maxSeatsPerOrder,counts:{available,held,sold,blocked,total}}]}` | READ | 공연·회차, 좌석 관리 | P0 |
| BE-02 | 공연·회차 등록·수정 | API 없음(seed·SQL로만) | `POST /admin/shows`, `PATCH /admin/shows/{id}`, `POST /admin/shows/{id}/sessions`, `PATCH /admin/sessions/{id}` (`If-Match` 버전, 판매 시작 후 시각·공연장 변경 금지 등 서버 검증) | CATALOG_EDIT(최고 관리자) | 공연·회차 | P1 |
| BE-03 | 회차 판매 상태 변경(판매 중지·재개·종료) | `SALES_CONTROL` 권한만 정의, 라우트 없음 | `POST /admin/sessions/{id}/sales-status {status:"ON_SALE"\|"PAUSED"\|"CLOSED", reason}` → `{id,salesStatus,changed}`; 진행 중 점유 처리 규칙 명시 | SALES_CONTROL + MFA 세션 | 공연·회차, 좌석 관리 | P0 |
| BE-04 | 좌석 가격 변경 | API 없음 | `POST /admin/sessions/{id}/prices {items:[{sessionSeatId,price}]\|{section,price}, reason}`; 판매·점유 좌석 제외, 판매 시작 후 금지 여부는 C 결정 | CATALOG_EDIT | 공연·회차 | P1 |
| BE-05 | 결제수단 설정 조회·변경 | 환경변수 `NAZIR_PAYMENT_METHODS`·`NAZIR_CARD_COMPANIES`만 | 1단계 `GET /admin/payment-methods`(현재 적용값 읽기 전용) → 2단계 DB 설정 + `POST` 변경(감사) | READ / SALES_CONTROL | 시스템 상태 또는 설정 | P2 |
| BE-06 | 관리자 계정 목록·생성 | 최초 테스트 계정 생성 함수만(HTTP 없음). 계정 제어 화면은 ID 직접 입력 | `GET /admin/accounts` → `{items:[{id,name,email(마스킹),role,isActive,mfaEnrolled,lastLoginAt}]}`; `POST /admin/accounts {email,name,role}` → 초대 토큰(1회, 만료) | ADMIN_MANAGE + MFA 세션 | 관리자 설정 | P1 |
| BE-07 | 관리자 역할 변경 | API 없음 | `POST /admin/accounts/{id}/role {role, reason}`(자기 자신·마지막 최고 관리자 강등 금지, 대상 세션 폐기) | ADMIN_MANAGE + MFA 세션 | 관리자 설정 | P2 |
| BE-08 | 판매·매출 집계 | 집계 API 없음. 대시보드는 목록 100건 한도 정확 건수만 표시 | `GET /admin/stats/sales?sessionId=&from=&to=` → `{paidOrders,soldSeats,grossAmount,refundedAmount,netAmount,asOf}`(DB 시각 기준, 정확 정수 문자열); `GET /admin/stats/queues` → 상태별 정확 건수 | READ(금액은 최고 관리자 여부 C 결정) | 운영 현황 | P1 |
| BE-09 | QR·현장 입장 처리 | 티켓 `USED` 전환 API 없음 | `POST /admin/tickets/{ticketNumber}/check-in {sessionId}` → `{ticketId,status:"USED",changed,seatLabel}`; 중복 입장·다른 회차·VOID 거부 사유 코드; 오프라인 대비는 별도 설계 | 신규 `CHECK_IN`(현장 담당) | (Batch 3) 입장 | P1 |
| BE-10 | 환불 진행 상태 읽기 모델 | 접수·승인 여부가 읽기 API에 없어 최고 관리자는 감사 로그로 추정, 운영 담당자는 "확인 불가" | `GET /admin/refunds` 항목과 주문 상세 `refunds[]`에 `intakeRecordedAt`, `approvedAt`, `approvedByAdminId`, `pgExecutedAt`, `providerRefundId(마스킹)` 추가(개인정보 제외) | READ | 주문 상세, 환불 관리 | P0 |
| BE-11 | 환불 단건 조회 | 환불 상세 라우트 없음(주문 상세에서 찾아야 함) | `GET /admin/refunds/{id}` → 환불 + 항목(좌석·금액) + BE-10 필드 | READ | 환불 관리 | P1 |
| BE-12 | 확인 필요 사안 안전한 상세 | 상세가 메타데이터만(detail·메모 비공개) | 개인정보를 제거한 `summary`(사유 코드·관련 금액·발생 원인) 필드와 처리 메모 목록(작성자·시각) | READ | 확인 필요 사안 | P1 |
| BE-13 | 사안 밖 결제 재조회·증빙 처리 | 재조회는 사안 액션(REQUERY)으로만, 그 밖의 액션(증빙 확정·좌석 해제·초과 반환 생성)은 503 | `POST /admin/payments/{id}/requery {reason}`; 증빙 기반 액션은 C 정책 확정 후 개별 라우트 | PAYMENT_REQUERY / REVIEW_WITH_EVIDENCE | 결제 상세, 사안 상세 | P1 |
| BE-14 | 계정 제어의 rate limit 예산 분리 | `account-control`이 행위자 이메일의 `admin.login.email`(10분 5회) 예산을 로그인·MFA와 공유 → 로그인+MFA 등록 직후에는 보안 사고 대응(세션 종료)이 429로 막힘(로컬 E2E에서 재현) | `admin.control.*` 별도 정책(또는 성공한 로그인·제어는 비차감) | — | 관리자 설정 | P0 |
| BE-15 | 검증 보류 사유 코드 세분화 | `lookupRefundEvidence`가 상태 불일치·PG 실행 기록 없음·결제 키 없음 모두 `REFUND_NOT_VERIFYING` | `PAYMENT_KEY_MISSING`, `PG_EXECUTION_NOT_RECORDED` 등 분리(화면은 현재 통합 문구로 안내) | — | 주문 상세(환불) | P2 |
| BE-16 | 관리자 이름 표시 | 목록·감사 로그·상태 이력에 관리자 ID만 | 응답에 `adminName` 포함 또는 `GET /admin/accounts/names?ids=` | READ | 감사 로그, 이력 | P2 |
| BE-17 | `/admin/me`에 MFA 상태 | 등록 여부·현재 세션 MFA 인증 여부를 알 수 없어 MFA 필요 기능은 실패 후 안내 | `GET /admin/me` → `{…, mfaEnrolled, sessionMfaVerified, sessionExpiresAt}` | 본인 | 전체(버튼 사전 안내), 설정 | P1 |
| BE-18 | 관리자 좌석 응답에 배치 버전 | 관리자 `GET /admin/sessions/{id}/seats`에 `seat_map_version` 없음 → 공개 좌석 API에서 따로 읽음(공개 회차만 가능) | 응답에 `seatMap:{version}` 추가(공개 API와 같은 값) | READ | 좌석 관리 | P1 |
| BE-19 | 예비 사석(사석) 구분 | 서버는 `BLOCKED` 하나뿐 → 운영 차단과 예비 사석을 구분할 수 없어 실서버 화면은 "판매 차단(사석 포함)"으로만 표시 | 좌석 응답에 `holdbackKind: "RESERVE" \| "OPERATOR" \| null`(또는 `blockReason`) 추가, 개방 시 감사 로그에 구분 기록. 값의 확정은 C·B 결정 | READ / SEAT_UNBLOCK | 좌석 관리, 운영 현황 | P1 |
| CM-03 | 데모(/admin/demo) 접근 보호 | 데모는 Preview에서만 열림(`VERCEL_ENV=preview`). Preview는 Vercel Authentication으로 보호됨을 확인(비로그인 → SSO 302). A-2는 보호 설정을 바꿀 권한이 없음 | 1) Preview 보호 유지 2) 검수자에게 팀 초대 또는 기한 있는 공유 링크 발급(소유자) 3) 필요 시 프로젝트 환경 변수 `NAZIR_ADMIN_DEMO=off`로 즉시 차단 4) 운영 도메인에는 열리지 않음(코드 고정) | — | 데모 | P0 |
| CM-01 | `/admin` 응답 헤더(공통 설정) | robots 메타만 가능. HTML 캐시 금지는 관리자 레이아웃에서 해결(`private, no-store` 확인) | `next.config` `headers()`에 `/admin/:path*` → `X-Robots-Tag: noindex, nofollow`, `Cache-Control: no-store`, `Referrer-Policy: no-referrer`(공통 영역이라 A-2가 수정하지 않음) | — | 전체 | P0 |
| CM-02 | `robots.txt`에 `/admin` 제외 | 공통 영역 | `Disallow: /admin` (단, 경로 노출이 문제면 메타·헤더만 유지 — F 판단) | — | 전체 | P2 |

## 참고: 현재 서버 동작 중 화면에 반영한 제약

- 운영 환경(`VERCEL_ENV=production` 등)에서는 관리자 API 503 `ADMIN_AUTH_UNAVAILABLE` → 화면은 비활성 안내만 표시(우회 없음).
- MFA 세션 필요: 모니터링, 환불 접수 기록, 개인정보 원문 열람, 계정 제어. 비밀번호 전용 로컬 세션에서는 서버 401 → 화면이 "MFA 세션 필요"로 구분 안내.
- 대시보드 매출·환불 집계는 BE-08 전까지 실서버에서 "집계 미연결"로 표시하고 숫자를 만들지 않는다(데모만 합성 집계).
- 좌석 정산(검증 → 완료)은 서버에서 비활성(`SEAT_REFUND_NOT_READY`) — 화면은 "검증 중 유지"로 안내.
