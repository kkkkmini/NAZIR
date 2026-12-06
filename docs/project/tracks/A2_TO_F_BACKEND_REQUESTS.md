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

---

## 1차 사용자 검수 반영 추가 요청 (2026-12-04, A2-R01~R16)

기존 ID(BE-01~19, CM-01~03)는 그대로 두고 새 번호만 붙였다. 아래 기능은 **데모(/admin/demo)에서만** 목표 경험으로 구현했고(`src/components/admin/demo/ops.ts`, 계약 `src/components/admin/api/ops.ts`), 실서버 콘솔은 `ops === null`이라 기능을 숨기거나 "서버 미지원"으로 안내한다. 실서버 API를 흉내 내거나 서버가 받지 않는 필드를 보내지 않는다.

각 항목: **현재 지원** · **실서버 제약(현재 화면)** · **데모 UX** · **제안 계약** · **권한** · **정합성·실패 처리** · **우선** · **검증 방법**

### BE-20 예매 통합 검색 (R01·R02·R04)
- 현재 지원: `GET /admin/orders?orderNumber=`(정확 일치)·status·sessionId만. 이름·전화번호 검색 없음(서버가 마스킹 값만 보유·반환).
- 실서버 제약: 화면은 예매번호·상태·회차 조회만 제공하고 "이름·전화번호 검색은 BE-20 연결 후"로 안내. **로드된 페이지만 거르는 가짜 전체 검색을 하지 않음.**
- 데모 UX: 검색창 하나(예매번호·이름·전화번호 뒤 4자리 이상, 하이픈 무시) + 상태·회차·예매일·예외(중복 결제·환불 실패·좌석 변경) 필터, 결과 총 건수 표시.
- 계약: `GET /admin/bookings?q=&sessionId=&state=&flag=&from=&to=&limit&offset` → `{items:[BookingRow], total}`. 이름은 정규화 일치(부분), 전화번호는 서버 측 HMAC 블라인드 인덱스(뒤 4자리·전체)로 검색 — 평문 저장·LIKE 금지. `state`는 BE-22 매핑.
- 권한: READ. 검색어는 감사 로그에 해시만 기록.
- 정합성·실패: 검색 대상은 DB 전체, `total`은 정확 값(상한 시 `totalCapped`). 짧은 질의(전화 3자리 이하) 거부 `QUERY_TOO_SHORT`.
- 우선: P0 · 검증: 이름·전화(하이픈 유무)·예매번호 각각 전체 DB에서 일치, 페이지 크기와 무관한 total.

### BE-21 예매자 개인정보 열람 정책 (R05)
- 현재 지원: 목록·상세 마스킹, 최고 관리자 + MFA + 사유 + 항목별 1분 원문 열람(`PII_REVEAL`).
- 실서버 제약: 그대로 유지. 프론트에서 원문 API를 반복 호출해 목록을 복원하지 않음.
- 데모 UX: 합의된 목표 정책대로 인증된 관리자에게 이름·연락처 전체 표시(가상 인물).
- 계약(정책 확정 후): 역할별 `piiView: "MASKED" | "FULL"` 서버 설정, `FULL`이면 목록·상세가 원문 반환, 접근은 화면 단위로 감사(`PII_LIST_VIEW` 집계). 결정은 C(개인정보 책임자).
- 권한: 신규 `PII_FULL_VIEW` 또는 역할 정책 · 우선: P0(정책 결정) · 검증: STAFF/SUPER별 응답 마스킹 차이, 감사 기록 생성.

### BE-22 예매 상태 읽기 모델 (R03·R04)
- 현재 지원: 주문·결제·환불·티켓 상태가 따로 내려옴.
- 실서버 제약: 화면은 기존 상태 배지를 그대로 사용. 데모는 `model/booking.ts`에서 조합(모르는 상태는 "상태 확인 필요", 정상으로 표시하지 않음).
- 계약: 목록·상세에 `bookingState`(CONFIRMED·PAYMENT_PENDING·PAYMENT_CHECK·REFUND_REQUESTED·REFUND_PROCESSING·PARTIAL_CANCELED·CANCELED·PAYMENT_FAILED·EXPIRED·NEEDS_REVIEW)와 `flags[]`(EXCESS_PAYMENT·REFUND_FAILED·SEAT_CHANGED)를 서버가 계산해 반환 — 화면마다 다른 해석 방지.
- 권한: READ · 우선: P1 · 검증: `tests/unit/admin-frontend/ops.test.ts` 매핑 표와 서버 결과 대조.

### BE-23 직접 환불(승인 단계 없음) (R06)
- 현재 지원: 요청 → 접수(미사용 확인) → 승인 → PG 취소 실행 기록 → 검증 → 완료. 좌석 정산은 `SEAT_REFUND_NOT_READY`로 비활성.
- 실서버 제약: 기존 수동 흐름(RefundWorkflow) 유지.
- 데모 UX: 좌석 선택 → 금액·수수료(가상)·사유 → 최종 확인 → 결과. 완료 시 티켓 VOID, 좌석 판매 가능, 결제 환불 누적, 업무 건수·작업 기록 동시 반영. 실패·중복 결제·처리 대기 시나리오 포함.
- 계약: `POST /admin/orders/{id}/refunds/quote {itemIds}` → `{gross,fee,net,feeRule,refundable,blockedReason}`; `POST /admin/orders/{id}/refunds {itemIds, reason}` + `Idempotency-Key` → `{refundId,status,amount}` (내부에서 BE-24 호출, 한 트랜잭션으로 티켓·좌석·결제 반영). `POST /admin/payments/{id}/excess-refund {reason}`. `POST /admin/refunds/{id}/process {reason}`(실패 재처리).
- 권한: REFUND_REQUEST(+MFA 세션 여부 C 결정) · 정합성·실패: PG 실패 시 티켓·좌석을 바꾸지 않고 `FAILED`+사유 기록, 결과 불명은 `VERIFYING` 유지 후 재조회. 같은 키 재시도는 같은 결과.
- 우선: P0 · 검증: 성공·PG 실패·타임아웃·중복 요청 각각에서 티켓·좌석·결제 합계 일치.

### BE-24 PG 취소 API 연동
- 현재 지원: 관리자가 PG 콘솔에서 취소 후 "실행 기록"만 남김.
- 계약: Toss 취소 API(부분 취소 금액, `cancelReason`, idempotency) 서버 호출, 응답 `transactionKey` 저장, 웹훅·조회로 검증. 실키는 서버 비밀값.
- 권한: 서버 내부 · 우선: P0 · 검증: 샌드박스 부분·전체 취소, 중복 호출 무해.

### BE-25 판매 좌석 이동(원자적) (R14)
- 현재 지원: 없음.
- 실서버 제약: 좌석 변경 버튼 없음(데모 전용).
- 데모 UX: 좌석 관리에서 판매 좌석 → 예매자 → 좌석 변경 → 배치도에서 대상 선택, 또는 예매 상세의 좌석 변경. 변경 전후 비교 + 사유 + 확인.
- 계약: `POST /admin/order-items/{id}/move {toSessionSeatId, reason}` + `Idempotency-Key` → `{from,to,ticketNumber}`. 조건: 같은 회차·같은 가격·대상 AVAILABLE(점유·판매·차단·미개방 예비 사석 거부), 티켓 ISSUED, 진행 중 환불 없음. 한 트랜잭션(행 잠금)으로 원좌석 해제·대상 판매·티켓 재발급(이전 번호 무효)·Sheets 이벤트·감사.
- 권한: 신규 `SEAT_MOVE`(데모는 SEAT_BLOCK으로 대체) · 실패 코드: `TARGET_SOLD`·`TARGET_HELD`·`TARGET_BLOCKED`·`OTHER_SESSION`·`PRICE_MISMATCH`·`TICKET_NOT_MOVABLE`·`REFUND_IN_PROGRESS`.
- 우선: P1 · 검증: 동시 이동·동시 예매 경합에서 이중 판매 없음, 고객 화면·Sheets 일치.

### BE-26 좌석 배치 버전 관리 (R11)
- 현재 지원: `seat_map_version` 문자열, 배치 좌표는 프론트 번들(A-1·A-2 동일 원본).
- 계약: 배치 버전별 좌표·무대·출입구 위치를 한 곳(공용 패키지 또는 API)에서 관리하고 버전 변경 시 A-1·A-2 동시 갱신. 무대 위치는 원본 xlsx로 확정(현재는 사진 기반 추정: 격자 10~30열).
- 우선: P2 · 검증: 원본 대조 테스트(`venue.test.ts`·`ops.test.ts`).

### BE-27 좌석 차단·개방 사유 감사 (R13)
- 현재 지원: `POST /admin/sessions/{s}/seats/{id}/block|unblock`는 사유를 받지 않음, 감사에는 작업자·시각·좌석만.
- 실서버 제약: **사유 필드를 보내지 않고** "서버가 사유를 받지 않습니다(BE-27)" 안내.
- 데모 UX: 차단·개방 모두 사유 필수, 작업 기록에 회차·좌석·변경 전후·사유·실패 결과.
- 계약: 요청 본문 `{reason}`(2–200자) 필수, 감사 `metadata:{before,after,reason,holdbackKind}`; 예비 사석 개방은 `RESERVE_RELEASE` 액션으로 구분(BE-19).
- 권한: SEAT_BLOCK·SEAT_UNBLOCK · 우선: P1 · 검증: 사유 누락 400, 감사 행 필드.

### BE-28 운영 현황 집계 확장 (R03·R16, BE-08 확장)
- 계약: BE-08에 더해 `GET /admin/stats/overview` → `{soldTickets, openSeats(판매+점유+판매 가능, 개방 예비 사석 포함), ticketSales, approvedTotal, refundedTotal, netPaid, excessOutstanding, sessions[{sold,held,available,reserveClosed,reserveOpened,blocked,openSeats}], trend[{date,tickets}], tasks{refundRequested,refundProcessing,paymentCheck,excess,sheetsFailed,otherCases}}`. 업무 건수는 한 건을 한 곳에만 셈(중복 제외 규칙 서버 고정).
- 실서버 제약: 금액은 "집계 미연결", 좌석·예매율은 공개 카탈로그 정확 집계만. **정산 금액이 아님을 표시.**
- 우선: P1 · 검증: 데모 합계식(`ops.test.ts`)과 SQL 결과 대조.

### BE-29 작업 기록 확장 (R08·R09, BE-16 확장)
- 현재 지원: `GET /admin/audit-logs`(adminId·targetId·action 정확 일치, 최고 관리자만).
- 실서버 제약: 이름 칸은 "이름 확인 불가" + 관리자 ID.
- 계약: 응답에 `adminName, sessionId, orderNumber, seatLabels[], before, after, reason, result`; `q`(관리자 이름·예매번호·좌석·사유) 통합 검색, 기간 필터.
- 권한: AUDIT_READ(운영 담당자 열람 범위는 C 결정) · 우선: P1 · 검증: 좌석 "C5" 검색이 "C열 5번" 기록을 찾음.

### BE-30 서비스 상태 요약 (R10)
- 현재 지원: `GET /admin/monitoring`(예약 작업·알림 의도·대사 보고서, MFA 필요).
- 실서버 제약: 원자료만 표시, 화면이 "정상"을 판정하지 않음.
- 계약: `GET /admin/health/summary` → `{items:[{key:BOOKING|PAYMENT|DATA|SHEETS, state:OK|WARN|DOWN|UNKNOWN, detail, checkedAt}]}` — 근거(마지막 성공 시각·임계값) 없으면 `UNKNOWN`.
- 우선: P1 · 검증: 예약 작업 중단·PG 미확정 누적 시 WARN/DOWN.

### BE-31 Google Sheets 연동 상태 (R07)
- 현재 지원: DEAD 이벤트 목록·재전송.
- 계약: `GET /admin/sheets/status` → `{state,lastSyncedAt,synced,pending,failed,sheetLabel}`(시트 URL·ID는 최고 관리자만).
- 우선: P2 · 검증: 전송 지연·실패 수치가 outbox와 일치.

### BE-32 정산 자료
- 현재 지원: 없음(대사 보고서만). 운영 현황 금액은 정산이 아니다.
- 계약: 회차·기간별 승인·취소·수수료·순액, PG 정산 파일 대사 결과 내보내기(CSV, 최고 관리자 + MFA).
- 우선: P2.

### BE-33 관리자 보안 초기 설정
- 현재 지원: 테스트 관리자 생성 함수만, MFA는 로그인 후 본인 등록.
- 계약: 첫 최고 관리자 초대(1회 토큰)·MFA 등록 강제·복구 절차 문서화, 운영 전 비밀번호 전용 세션 금지 옵션.
- 우선: P0(운영 개시 전).

### BE-34 주문 목록 업무 필터 (A-2 페이지 계층 감사)
- 현재: 주문 목록은 상태·예매번호·회차 필터뿐 → 운영 대시보드의 환불·사안 큐가 원장 화면을 거친다.
- 계약: `GET /admin/orders?refundStatus=REQUESTED|VERIFYING|FAILED&hasOpenCase=true&caseType=` (READ).
- 우선: P1.

### BE-35 확인 필요 사안 요약
- 현재: 사안 detail 미제공 → 예매 상세 사안 카드는 유형별 고정 문구.
- 계약: 사안 응답에 개인정보 없는 `summary`(원인 코드·관련 금액).
- 우선: P2.

### BE-36 예매 검색 POST (BE-20 확장)
- 현재: 데모는 검색어를 URL에서 제외하고 탭 메모리에만 둔다.
- 계약: `POST /admin/bookings/search {q, filters}` — 이름·전화번호가 URL·접근 로그·브라우저 기록에 남지 않게.
- 우선: P1(BE-20과 함께).

### BE-37 초과 결제 반환 실패 재처리
- 현재: 데모는 같은 결제에 FAILED 반환이 있으면 새 반환을 409로 막고 실패 건 재처리만 허용.
- 계약: 실패한 반환 건 재시도 엔드포인트(같은 refund id), 실패 건 존재 시 새 반환 생성 거부, 멱등 키.
- 우선: P0(BE-13·BE-24와 함께).

### 정책 결정 요청(C·D)
| ID | 결정 사항 | 현재 데모 처리 |
|---|---|---|
| D-01 | 환불 수수료 규칙(15일 전 무료, 14일 전 단계 수수료, 전날 80%, 당일 불가 — **미확정**) | 가상 예시로만 계산하고 "확정 정책 아님" 표시. 실서버 미적용 |
| D-02 | 예매자 개인정보 전체 열람 범위(BE-21) | 데모만 전체 표시 |
| D-03 | 예비 사석 개방 기준·승인자 | 사유 필수, 자동 개방 없음 |
| D-04 | 환불 직접 처리 권한(STAFF 포함 여부·금액 한도) | REFUND_REQUEST 보유 시 직접 처리 |

### A-1 요청(코드 수정하지 않음)
- **A1-REQ-01 무대 위치**: A-1 좌석 선택 화면(커밋 3419968 기준)의 무대가 좌석 블록 가운데 고정 폭(`max-w-[30rem]`) 막대다. 원본 배치도 사진(`docs/design/reference/lumina-art-hall-seat-guide.jpg`) 기준 무대는 격자 약 10~30열(C2 열부터 A16 바로 바깥까지, 통로 21열 기준 왼쪽 치우침). A-2는 `VenueLayout.stage = {from:10,to:30}`로 반영했다. 원본 xlsx 확인 후 같은 값으로 맞춰 주기를 요청(BE-26과 함께 공용화).
