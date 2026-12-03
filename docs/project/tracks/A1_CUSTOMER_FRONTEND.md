# Track A-1 — 고객 프런트엔드 진행 기록

- 작업 브랜치: `claude/nazir-a1-customer-frontend`
- 기준: `claude/nazir-integration` @ `188cd74` (CI 46897212666 success). 통합 브랜치는 수정·병합하지 않았다.
- 공연 데이터: `gpt/nazir-track-b-performance-data` @ `d6db598`의 `docs/project/tracks/b-performance-data/`만 동기화했다(브랜치 전체 병합 아님).
- 범위: 고객 화면만. 관리자 화면은 이 트랙에서 제외.
- 기록일: 2026-12-03 KST

## 1. 화면 상태

| 화면 | 상태 | 데이터 출처 |
|---|---|---|
| A1 공연 소개(/) | 실제 연결 | 공연 사실: Track B 확정값(`src/content`). 회차·판매 상태·가격: 공개 카탈로그(서버). 예매 버튼 상태도 서버 회차 상태로만 정한다. |
| A3-1 회차 선택(/booking) | 실제 연결(기존) | 공개 카탈로그 |
| A3-2 본인인증(/booking/verify) | 실제 연결(기존) | identity API. local/test는 Mock 본인인증 |
| A3-3 좌석 선택(/booking/seats) | 실제 연결 | 좌석 API + 루미나아트홀 배치도(200석), POST /orders, my-quota |
| A3-4 주문 확인·결제(/booking/order) | 실제 연결 | 주문·결제 시작 API. 결제창은 Toss만(아래 4절) |
| A3-5 결제 결과(/booking/orders/{id}/result) | 실제 연결 | Step 7 주문 조회 + 결제 상태 polling |
| A4-2 내 예매 목록(/orders) | 실제 연결 | Step 7 GET /orders(페이지) |
| A4-3 예매 상세·확인서(/orders/{id}) | 실제 연결 | Step 7 GET /orders/{id}, /confirmation |
| 정책·시스템 페이지 | 준비 중 표시 유지 | 이용약관·개인정보·취소환불·사업자·고객문의는 미승인 내용 게시 안 함(기존 PolicyPage) |

## 2. 구현 요약

### 좌석 배치도 (A3-3)
- `src/components/seats/venue/lumina-seats.generated.ts`: Track B `seat-inventory.workbook-draft.csv`에서 만든 물리 배치(키·열·번호·격자 위치). 판매 상태·가격은 들어 있지 않다.
- `venue-layout.ts` `bindLayout(version, seats)`: 서버 seat-map version이 정확히 `lumina-final_250407-basic`일 때만 배치도를 쓴다. 알 수 없는 버전, 빈 응답, 중복 키, 중복 좌석 ID, 배치도에 없는 키는 모두 **선택 불가 화면**(fail-closed). 서버 좌석이 없는 위치는 "판매하지 않는 좌석"으로만 그린다.
- 주문에는 서버의 `sessionSeatId`만 보낸다. 상태·가격은 서버 값 그대로.
- 접근성: 좌석마다 버튼, `aria-label`("A열 1번, 40,000원, 선택 가능"), `aria-pressed`, 선택 불가 `aria-disabled`. 모바일은 가로 스크롤(초기 위치 중앙).
- 사석 29석은 서버 상태 BLOCKED 그대로 표시. 자동 개방 없음.

### 주문 정책 반영
- 한 주문 최대 10석(서버 `maxSeatsPerOrder`), 누적 한도 없음, 같은 회차 결제 전 주문 1건(서버 `ACTIVE_ORDER_EXISTS` → 기존 주문으로 안내).
- 7분 점유, 연장 없음. 좌석 변경 = 취소 후 재예매(`POST /orders/{id}/cancel`).
- 옛 "1인 최대 4석"·누적 한도 문구 제거.
- 결제 성공 여부는 화면이 판단하지 않는다. 결제창 복귀(`?return=`)는 결과가 아니며 DB 상태만 표시, 확인 중이면 polling.

### 조회·확인서 (A3-5, A4)
- 권한은 이 요청의 쿠키(예매·조회 인증 세션 또는 주문 접근 세션)로 서버가 정한다. 권한 없음 → 본인인증 안내, 남의 주문·없는 주문 → 같은 "찾을 수 없음".
- 결제·취소 버튼은 서버의 `canPay`/`canCancel`이 true일 때만(조회 인증·주문 접근 링크는 안내 문구).
- 확인서(PAID만): 예매 번호, 공연·일시, 객석 입장(−30분)·종료 예정(+110분), 공연장·주소, 가린 예매자 정보, 좌석, 금액, 결제수단·완료 시각, 확정 관람 안내, 취소·환불 안내 링크.
  - 원래 결제 금액(`totalAmount`)과 유효 티켓 금액(`validTicketAmount`)이 다르면 둘 다 표시.
  - 이름·휴대전화·결제 정보가 없으면(복호화 불가·삭제) "확인할 수 없음". 지어내지 않는다.
  - 티켓 수령 절차·매표소 운영 시각(제안 단계), 고객센터 연락처(미확정)는 표시하지 않는다.

### 정리
- 쓰지 않는 다크 컴포넌트 삭제: `hold-preview`, `order-summary`, `selected-session-summary`, 예매 단계 헤더 다크 변형.
- 공통 `site-header`/`site-footer`/`globals.css`는 A-2와 충돌을 피하려고 건드리지 않았다(다크 tone 코드는 남아 있으나 사용처 없음).
- `eslint.config.mjs`: Track B CommonJS 검증 스크립트(`docs/.../validate-data.cjs`)만 lint 대상에서 뺐다.

## 3. 로컬 테스트 환경(local/test 전용)
- `scripts/a1-local-lumina-test-data.ts`: Track B 초안을 로컬 DB에 넣는다(200석×6회차=1200, 판매 171/사석 29, 40,000원). seed guard로 local/test DB만 허용. **운영 import가 아니다**(Track F 담당).
- `scripts/a1-local-mock-pay.ts <orderId> approve|decline|unknown`: 실제 서버 결제 흐름(startPayment → Tx1 → Mock PG → Tx2/Tx3)으로 결제를 끝내는 하네스. Mock은 브라우저 경로가 없도록 설계되어 있어 별도 프로세스로만 쓴다. 앱 코드·라우트 추가 없음.
- 실행: `.env.local`(gitignored)에 `NAZIR_CATALOG_SOURCE=db`, `NAZIR_IDENTITY_FLOW=live`, Mock 본인인증/결제, 로컬 `DATABASE_URL`.

## 4. 검증 결과 (2026-12-03, 이 세션)

| 항목 | 결과 |
|---|---|
| `npm run lint` | 통과(오류 0, 기존 경고 2) |
| `npm run typecheck` | 통과 |
| `npm test` | 68 파일 / 1202 테스트 통과(신규 `tests/unit/lumina-layout.test.ts` 9개 포함) |
| `npm run test:db` (로컬 PostgreSQL) | 49 파일 / 1015 테스트 통과 |
| `npm run build` | 통과 |
| `npm run check:bundle` | 통과 |
| CI | 이번 push 결과는 최종 보고에 기록 |

### 브라우저 E2E (Playwright, 375px·1280px, 로컬 DB + Mock 본인인증 + Mock 결제 하네스)

| 시나리오 | 결과 |
|---|---|
| 6회차 × 200석, 좌석 ID·키 고유, 전석 40,000원, version 일치, 회차별 BLOCKED 29 | PASS |
| 배치도 200석 표시, 선택 가능 171 | PASS |
| 11번째 좌석 선택 거부(UI), 10석 주문 생성 | PASS |
| 11석 직접 요청 → 서버 400 VALIDATION_FAILED | PASS |
| 같은 회차 활성 주문 있을 때 새 선택 차단 | PASS |
| 취소 후 1석 재주문 | PASS |
| 점유 만료(expire-orders job) → EXPIRED 결과 화면 | PASS |
| 같은 좌석 동시 요청: 한 명만 성공, 다른 사람은 안내 + 새로고침 | PASS |
| PAID 후 같은 회차 재예매 | PASS |
| 결제 승인 → PAID 결과·확인서·목록 | PASS (Mock) |
| 결제 거절 → PENDING, 다시 결제·취소 가능 | PASS (Mock) |
| 응답 유실 → PAYMENT_CONFIRMING, "다시 결제하지 마세요", polling | PASS (Mock) |
| 조회 인증(LOOKUP)으로 목록·확인서, 결제·취소 버튼 없음 | PASS |
| 남의 주문 상세 → 찾을 수 없음 | PASS |
| **Toss Sandbox 결제창** | **미검증** — 이 환경에 Toss 테스트 키 없음, api.tosspayments.com 차단 |

화면 캡처: `docs/project/tracks/a1-screens/`.

## 5. 다른 트랙 의존·발견 사항

### Track F (백엔드·인프라)
1. **POST /orders 응답의 seatLabel**: `create-order.ts`가 `section_name`을 앞에 붙여 section이 null이면 "null A열 1번"이 된다(Step 7 조회는 `concat_ws`라 정상). 루미나 데이터는 section이 없다.
2. **seat_map_version 계약**: 프런트 배치도는 `venues.seat_map_version = "lumina-final_250407-basic"`일 때만 열린다. 운영 import도 이 값을 써야 한다. 다르면 좌석 화면은 선택 불가(의도된 동작).
3. **온라인 마감 15분 전**: `create-order`가 `starts_at > now()`만 검사한다. 15분 컷오프 서버 적용 필요(화면은 서버 상태만 따른다).
4. 운영·Preview DB에 Track B 데이터 import, 판매 오픈 설정, Toss 결제 검증 Preview(보호된 환경)는 F 담당.
5. `components/seat-map/SeatMap.tsx`(/shows/[slug] 백엔드 페이지, 계약 테스트 사용)는 삭제하지 않았다.

### Track D (외부 연동)
- Toss Sandbox 키(`test_gck`/`test_gsk`)와 `TOSS_EXPECTED_MIDS`가 있는 보호된 Preview에서 결제창 E2E 필요. 결제수단 노출은 D 검증 결과만.

### Track C / 사용자 결정
- 고객센터 연락처, 취소·환불 규정 본문, 티켓 수령 절차·매표소 운영 시각(제안 단계) 승인 후 화면 반영.
- 12/9 공개 자료(포스터·시놉시스·출연진) 공개 범위.
- 예매 오픈 시각(12/25 목표, 시각 미정).

## 6. 통합 시 주의
- 공통 파일 변경: `eslint.config.mjs`(ignore 1줄), `src/content/nazir.ts`·`venue.ts`(공연 사실 필드 추가). `site-header`/`site-footer`/`globals.css`는 변경 없음.
- `src/server/orders/*`, `src/server/seats/*`, `src/server/booking/get-booking-sessions.ts`·`session-types.ts`(가격표 전달)는 화면용 어댑터만 바꿨다. 주문·결제 서비스 로직, DB 스키마는 변경 없음.
- `docs/project/tracks/b-performance-data/`는 d6db598과 같은 내용(F가 정본 통합 시 비교).
