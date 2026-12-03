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

## 4. 12/4 체험 대비 최종 보완 (commit 704fe46)

### A. 좌석 상태 실시간 갱신 (Q-031) — `use-live-seats.ts`
- 공개 좌석 API를 5초마다 재조회, 탭 복귀(visibilitychange/focus) 즉시 재조회. 백그라운드에서는 타이머 해제 + 진행 중 요청 abort.
- 요청은 항상 1개(AbortController). 네트워크·5xx 실패는 지수 백오프(최대 60초), 429는 `Retry-After` 우선. 실패해도 마지막 상태 유지 + "갱신 지연" 표시(`data-refresh`).
- 응답마다 `bindLayout` 재검사. 버전 변경·키 불일치 → 선택 중지(fail-closed). 404 → 판매 불가 표시.
- 선택한 좌석이 더 이상 AVAILABLE이 아니면 그 좌석만 해제하고 안내(나머지 선택 유지). 좌석 확보 실패(SEAT_UNAVAILABLE) 시 즉시 재조회.
- 최종 판단은 POST /orders 서버 원자적 검증. 갱신은 표시용.
- F 한도 정합: `catalog.seats.ip` 300/60초 vs 탭당 최대 12회/분 → 같은 IP(공용 Wi-Fi)에서 약 25탭 동시 시 429 가능, 화면은 Retry-After로 물러남.

### B. 좌석 배치도 — HTML/CSS Grid 유지(SVG 미채택)
- 이유: 좌석마다 실제 `<button>`(포커스·aria-pressed·키보드·스크린리더)이 필요, 200석 규모에서 성능 문제 없음, 기존 배치 데이터(격자 좌표)를 다시 쓰지 않아도 됨. SVG는 접근성·터치 타깃을 별도로 다시 만들어야 한다.
- 크기 단계 "전체/기본/크게"(크게 = 좌석 40px, 터치 정확도). "전체"는 화면 너비에 맞춤. 단계 변경 시 보던 중심 유지.
- 미니맵(SVG 개요): 현재 보이는 영역 표시, 눌러서 이동 → 전체 구조·위치 파악.
- "판매하지 않는 좌석"(승인된 제외/사석 BLOCKED)과 "좌석 정보 없음"(배치도에는 있으나 서버 좌석 누락, 예상 밖)을 범례와 경고로 구분. 주문에는 서버 sessionSeatId·가격만 사용.

### C. 판매 상태 화면 (Q-030/032/033)
| 서버 상태 | 화면 |
|---|---|
| ON_SALE | 선택 가능 |
| TEMPORARILY_UNAVAILABLE | 일시 품절(다른 사람이 점유 중, 다시 열릴 수 있음) |
| SOLD_OUT | 매진 |
| PAUSED | 판매 일시 중지(갱신 중 전환되면 선택 즉시 중지) |
| CLOSED / CANCELED | 판매 종료 / 회차 취소 |
| UPCOMING / PREPARING | 예매 오픈 예정 / 준비 중 |
| 좌석 데이터 없음·버전 불일치 | 좌석 정보를 불러올 수 없음(선택 불가) |
| 네트워크 오류·429 | 마지막 상태 유지 + 갱신 지연 안내 |
| 인증 만료·없음 | 본인인증 안내 |
| 결제 미확정(PAYMENT_CONFIRMING/UNKNOWN) | "다시 결제하지 마세요" + 자동 확인 |
- 고객센터·환불 규정·사업자 정보는 게시하지 않았다(자리만 PolicyPage로 유지, 승인 시 문구만 채움).
- 서버가 구분하지 않는 것은 추측하지 않음 → F 계약 공백: SOLD_OUT과 "사석만 남음" 구분은 서버 결정, PREPARING은 재고 없음 의미로만 사용.

## 5. 검증 결과 (2026-12-03)

| 항목 | 결과 |
|---|---|
| `npm run lint` | 통과(오류 0, 기존 경고 2) |
| `npm run typecheck` | 통과 |
| `npm test` | 1202/1202 |
| `npm run test:db` | 1015/1015 |
| `npm run build` / `check:bundle` | 통과 |
| E2E `e2e/a1/run.mjs` | **54/54 PASS**, 같은 DB에서 재실행도 54/54(반복 가능) |

### E2E 실행 방법 (local/test 전용)
```
set -a; . ./.env.local; set +a
npm run dev -- -p 3100   # 별도 터미널
node e2e/a1/run.mjs [--only=refresh,map] [--shots=<dir>]
```
- 로컬 DB(nazir_dev/test)와 NAZIR_RUNTIME_ENV=local|test가 아니면 실행을 거부한다. 시나리오마다 로컬 rate-limit 카운터를 지운다.
- 시나리오: integrity, landing(320/375/390/1280), boundaries(1/10/11석·활성 주문·취소·만료), refresh(해제·주기·숨김·복귀·429·네트워크), race, map(320/390/1280), payment, repeat, lookup(375/1280), states.
- 화면 캡처 PDF: `docs/project/tracks/a1-screens/A1_screens_final.pdf`.

### Mock 하네스 결과와 Toss 검증의 구분
- 결제 승인·거절·응답 유실→복구→PAID는 **Mock 하네스**(`scripts/a1-local-mock-pay.ts`, 별도 프로세스, 앱 경로 추가 없음)로 실제 서버 결제 흐름을 검증한 것이다. 운영 코드에 Mock 경로나 가짜 결제 성공은 없다.
- **Toss Sandbox 결제창, 실제 NICE 본인인증은 이 환경에서 검증 불가**(키 없음, 외부 호스트 차단) → F/D 보호 Preview에서 검증.

## 6. 12/4 테스트 사이트(보호된 Preview) 요구 사항 — Track F
- 환경 변수(값은 기록하지 않음): `NAZIR_RUNTIME_ENV`, `NAZIR_APP_ORIGIN`, `DATABASE_URL`(격리된 Preview DB), `NAZIR_CATALOG_SOURCE=db`, `NAZIR_IDENTITY_FLOW=live`, `IDENTITY_PROVIDER`, `PAYMENT_PROVIDER`, `CRON_SECRET`, 키 세트 `NAZIR_CSRF_KEYS/_CURRENT`, `NAZIR_RATE_LIMIT_KEYS/_CURRENT`, `NAZIR_SUBJECT_HMAC_KEYS/_CURRENT`, `NAZIR_PII_ENC_KEYS/_CURRENT`, `NAZIR_PROVIDER_CTX_ENC_KEYS/_CURRENT`, 클라이언트 IP 설정(`NAZIR_CLIENT_IP_SOURCE`), Toss 테스트 키(`test_gck`/`test_gsk`)와 `TOSS_EXPECTED_MIDS`.
- Preview에서 Mock 본인인증을 켤지는 F 판단(운영에서는 금지). 
- 데이터 조건: Track B 데이터를 격리 Preview DB에 import, `venues.seat_map_version = "lumina-final_250407-basic"`, 6회차×200석(판매 171/사석 29), 판매 상태 ON_SALE 회차 1개 이상, expire/recovery cron 동작.
- 접근 보호(Vercel Deployment Protection 등)와 체험자 안내.

## 7. 다른 트랙 의존·발견 사항

### Track F
1. POST /orders 응답 seatLabel이 section null일 때 "null A열 1번"(Step 7 조회는 정상).
2. seat_map_version 계약(위 값과 정확히 일치해야 좌석 화면이 열림).
3. 온라인 마감 15분 전 컷오프 미적용(`starts_at > now()`만 검사).
4. Track B 데이터의 격리 Preview DB import, 판매 오픈 설정.
5. 판매 상태·좌석 갱신 계약: 응답의 `session.status/sellable`을 화면이 그대로 씀. SOLD_OUT vs 사석만 남음 구분은 서버가 정해야 함.
6. `order.create.session` 30분 3회: 체험자가 취소·재예매를 반복하면 429로 막힐 수 있음 → 체험 기간 한도 검토.
7. 좌석 조회 한도 300/분/IP와 공용 IP 다수 탭(위 A 참고).
8. PG에서 not-found인 결제 미확정 주문은 보호 상태로 남음(재조회 일정만 연장) → 운영 정책 검토.
9. 통합 후 전체 회귀 검증.

### Track D
- 보호된 Preview에서 Toss Sandbox 결제창 E2E(승인·취소·실패·복귀), 결제수단 노출. 실제 본인인증 연동.

### Track C / 사용자 결정(미확정 — 화면에 게시하지 않음)
- 고객센터 연락처, 취소·환불 규정 본문, 수수료, 티켓 수령 절차·매표소 운영 시각, 사업자 정보, 예매 오픈 시각(12/25 목표), 12/9 공개 자료 범위.

## 8. 통합 시 주의
- 공통 파일 변경: `eslint.config.mjs`(ignore 1줄), `src/content/nazir.ts`·`venue.ts`. `site-header`/`site-footer`/`globals.css` 변경 없음.
- 서버 변경은 화면용 어댑터만(`src/server/seats/*` not-sellable 구분 포함). 주문·결제 로직·스키마 변경 없음.
- `docs/project/tracks/b-performance-data/`는 d6db598과 동일.
