# Track A-1 — 디자인·UI/UX 검수 안내 (1단계, 독립 검수)

- 대상 브랜치: `claude/nazir-a1-customer-frontend` (통합 브랜치·Track F와 통합하지 않음)
- 디자인은 검수 전까지 변경하지 않음. 이 문서는 체험 방법만 정리한다.

## 1. 보호된 Preview 제공 가능 여부 — 현재 불가 (필요 사항)
확인 결과(2026-12-03): 연결된 Vercel 팀 `kkkkmini's projects`에 프로젝트가 **0개**. 새 프로젝트 생성·외부 DB 연결은 외부 서비스 활성화라 별도 승인 없이 하지 않았다.

Preview를 열려면 다음이 필요하다(모두 승인 필요):
1. Vercel 프로젝트 생성(저장소 `kkkkmini/nazir`, 브랜치 `claude/nazir-a1-customer-frontend`) + **Deployment Protection**(Vercel 인증 또는 비밀번호) — 휴대폰·PC 모두 같은 URL로 접속.
2. 검수 전용 PostgreSQL(운영과 분리, 예: Neon/Supabase 무료 DB) 1개 → `prisma migrate deploy` + `scripts/a1-local-lumina-test-data.ts`(200석×6회차, 40,000원).
3. 환경 변수(값은 새로 생성, 운영 키 재사용 금지): `A1_CUSTOMER_FRONTEND.md` 6절 목록.
4. **인증·결제 방식 결정**: Mock 본인인증·Mock 결제는 코드상 `NAZIR_RUNTIME_ENV=local|test`에서만 동작한다. 공개 URL에 test 런타임을 띄울지(보호 필수)는 F/사용자 결정. 결제창은 Toss Sandbox 키가 있어야 열린다.

→ 위가 준비되기 전에는 **아래 2절의 로컬 검수 환경**으로 전 화면을 체험할 수 있다.

## 2. 로컬 검수 환경 (PC, 같은 Wi-Fi의 휴대폰)
```
npm ci
# PostgreSQL 16 로컬, .env.local은 A1_CUSTOMER_FRONTEND.md 3절 참고 (local 런타임, Mock 인증/결제)
npx prisma migrate deploy
set -a; . ./.env.local; set +a
npx tsx scripts/a1-local-lumina-test-data.ts
npm run dev -- -p 3100 -H 0.0.0.0
```
- PC: http://localhost:3100 / 휴대폰: http://<PC의 내부 IP>:3100 (같은 Wi-Fi). 이때 `NAZIR_APP_ORIGIN`을 그 주소로 맞춘다.

## 3. 테스트 계정 (가짜 신원, 실제 사람 아님)
본인인증 단계에서 Mock 화면이 열리면 선택:
| 선택 | 이름 / 휴대전화 |
|---|---|
| 성공 A | 테스트사용자A / 01000000001 |
| 성공 B | 테스트사용자B / 01000000002 (다른 사람으로 동시 예매 체험) |
| 성공 C | 테스트사용자C / 01000000003 |
| 취소 / 실패 | 인증 취소·실패 화면 |

## 4. 체험 순서 (공연 소개 → 확인서 → 조회)
1. `/` 공연 소개 → 예매하기
2. 회차 선택(6회차) → 본인인증(성공 A) → 좌석 선택(최대 10석, 크기 단계·미니맵)
3. 주문 확인 → 결제: 결제창은 Toss 전용이라 로컬에서는 열리지 않음. 결제 결과는 아래 하네스로 만든다.
4. `/orders` 예매 목록 → 상세 → 예매 확인서

## 5. 예외 화면 체험 방법
| 화면 | 방법 |
|---|---|
| 결제 완료 | `npx tsx scripts/a1-local-mock-pay.ts <주문ID> approve` 후 결과 화면 새로고침 |
| 결제 실패 | 같은 명령 `decline` → 다시 결제·취소 가능 화면 |
| 결제 확인 중 | `unknown` → "다시 결제하지 마세요" 화면 |
| 점유 만료 | 7분 기다리거나 만료 job 실행 → 만료 결과 화면 |
| 좌석 경쟁 | 브라우저 2개(A, B)로 같은 좌석 확보 → 늦은 쪽 안내 |
| 자동 갱신 해제 | B가 좌석 확보 → A 화면에서 5초 내 선택 해제 안내 |
| 판매 일시 중지·종료·취소 | 로컬 DB에서 회차 상태 변경(e2e `states` 시나리오와 동일) |
| 활성 주문 있음 | 결제 전 같은 회차 재예매 시도 |
| 본인인증 필요 | 인증 없이 `/booking/seats` 접근 |
| 매진 | 로컬 DB에서 회차 좌석을 모두 판매/점유 처리 (서버 계산 상태로 표시) |
- 주문 ID는 결과 화면 주소 `/booking/orders/<주문ID>/result`에 있다.
- 자동 재현: `node e2e/a1/run.mjs` (54개 시나리오, 캡처 PDF `a1-screens/A1_screens_final.pdf`).

## 6. 테스트 환경과 실제 연동의 구분
| 기능 | 이 검수 환경 | 실제 연동 |
|---|---|---|
| 본인인증 | Mock(가짜 신원) | NICE — Track D, 미연동 |
| 결제 | 로컬 하네스가 실제 서버 결제 흐름을 진행 | Toss Sandbox 결제창 — 키 없음, 미검증 |
| 데이터 | 로컬 DB, Track B 초안(200석·6회차·40,000원) | 운영 import — Track F |
운영 코드에 Mock 경로·보안 우회는 추가하지 않았다.
