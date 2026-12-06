# Track F 통합 정본과 보호 리허설

## 2026-12-06 KST — 최종 사전검증 증거 및 이관

[CURRENT_STATE](../CURRENT_STATE.md)와 [INTEGRATION_BACKLOG](../INTEGRATION_BACKLOG.md)의 12/06 최신 절이 현행 판정이다. 이 파일 이하의 초기 계획/당시 미완료 항목은 실행 이력이다. F 독립 사전 준비는 종료, 실제 A 통합과 E2E/출시 승인은 미완료. 보호 Preview 배포와 DB read, Toss allowlist, Sheets readonly OAuth, owner direct Neon 스케줄러 smoke, backup role 권한 및 분리된 장애 fixture를 검증했다. 실제 Toss 승인·취소, 배포 runtime role MFA/Cron, Sheets Worker, populated Neon restore, 외부 알림·영구 스케줄러는 통합 후 검증. 12/06 Work 보고의 실행 원장 3건, 관련 테스트 56개 성공은 별도 로컬 증거이며 CI 2285에 합산하지 않는다. 비밀값·로컬 키 파일 경로는 저장소에 기록하지 않는다.

---

12월 6일 목표는 하나의 접근 보호된 테스트 환경에서 사용자가 실제 공연 좌석 기준으로 고객 예매와 관리자 운영을 직접 완주하는 것이다. 이번 리허설 대상은 자동결제 Plan A다.

## 소유권과 확인 근거

| 담당 | 정본과 책임 |
|---|---|
| F | 통합 브랜치, 운영 정책 인수, 백엔드/API/데이터 반영 계약, 통합 검증과 리허설 판정. C의 독립 작업을 종료하고 역사 자료를 보존한다. C 정본 [`9514a64`](https://github.com/kkkkmini/NAZIR/tree/9514a64d7a2fcb0a7d601399b6b946a15506e530/docs/project/tracks)의 운영 정책, 개정 결정, 법률 초안 세 파일은 통합과 내용이 일치한다. 적용 결정은 [DECISIONS](../../DECISIONS.md)를 따른다. |
| A-1 | 고객 화면과 기존 B의 공연·좌석 자료, 좌석 키, 최종 공개 범위를 관리한다. [A/B 인수인계 `d6db598`](https://github.com/kkkkmini/NAZIR/blob/d6db598a63c6662e9725b6ceadac677985bfaf68/docs/project/tracks/b-performance-data/TRACK_B_TO_A_FINAL_HANDOFF.md)가 최신 작성본이다. |
| A-2 | 관리자 화면과 F 관리자 API 연결을 담당한다. |
| D | 사업자·재단·외부 계약과 제공사 요구사항을 담당한다. 배포·DB·Sheets·Toss 기술 연동과 스케줄은 F 소유다. [D 인수인계 `e381970`](https://github.com/kkkkmini/NAZIR/blob/e381970eb925344eeb76b458383e8e4803c38b89/docs/project/tracks/D_EXTERNAL_INTEGRATIONS.md) §15까지 확인했다. |
| E | A-1/A-2/F 통합과 F 환경 확인 후 독립 QA를 실행한다. F 로컬 회귀와 통합 CI는 인수 근거로 전달한다. |
| 사용자 | 미확정 가격·배정의 사용 범위와 할인 정책, 최종 오픈 시각과 공개 범위, 안전·영구 제외 및 운영 출시를 승인한다. |

직전 12월 2일 통합 기준은 `a048949b5734855106fa60df80d229504a9cea28`이다. 12월 2일 [CI 46864712560](https://github.com/kkkkmini/NAZIR/actions/runs/46864712560) 로그에서 SHA, Unit 1,193개, PostgreSQL 1,015개를 확인했다. lint, typecheck, build, bundle, Prisma 검증도 통과했다. [기존 F 인수인계](F_FINAL_HANDOFF_20261202.md)는 이전 배치 이력이다.

A 작성본의 Node 검증을 다시 실행했다. 작성 모드는 200석·6회·1,200개 조합에서 오류 없이 통과했다. 출시 모드는 오픈 시각, 가격·배정과 물리 좌석 승인, 콘텐츠 공개 및 출시 승인 게이트에 걸렸다.

## 정책과 코드 대조

| 항목 | 적용 기준과 남은 작업 |
|---|---|
| 주문·좌석 | D-006은 주문당 최대 10매, 같은 사람·회차 누적 상한 없음, 활성 주문 1건, 비연장 7분 점유 및 남용 방지 유지. `create-order.ts`와 기존 통합 테스트가 기준이다. A는 SVG 키를 API 좌석에 대응시키고 주문에는 `sessionSeatId`만 보낸다. 10/11매, 동일인 재구매 및 동시 점유를 최종 환경에서 확인한다. |
| 공연 데이터 | 작성본은 기본 시트 번호석 200개 × 6회, 일반 후보 171석·예비 29석/회, 보조석 16석 초기 제외, 40,000원·수수료 0과 초대석 없음으로 작성됐다. 가격·배정 확정 판단과 판매용 반영은 승인까지 보류한다. 승인 대상 데이터와 리허설 전용 판매 창을 명시해 격리 DB에서 검증하고 운영 등록은 별도로 판단한다. |
| 마감과 예비석 | A 작성본의 회차별 온라인 마감은 시작 15분 전이다. 통합은 `sales-status`, `create-order`, `start-payment`, 장바구니 접근 및 환불 후 재판매에서 회차 시작과 공연 단위 창을 본다. 원격 F와 이번 후보는 신규 주문·결제 시작을 15분 전에 마감한다. 기존 승인 진행 중 또는 UNKNOWN은 보수적으로 보호하고 정상 복구한다. 후보 unblock은 SUPER_ADMIN과 필수 사유, 회차별 예비석 승인 표시 및 열린 판매 창을 요구한다. 회차별 승인된 예비석만 대상으로 하고 영구 제외·현장 티켓 충돌 방지, 사유와 감사 이력을 확인하기까지 화면에 자동 개방이나 마감 직전 해제를 노출하지 않는다. 10석 기준은 제안이다. |
| 환불 | Phase 1은 공연 시작 전 접수한 적격 미사용 티켓의 원 좌석가 전액, 좌석별 부분 환불 가능, 수수료 0. 실제 접수 시각과 본인·주문 확인, 관리자 승인, PG 실행 증빙, 서버 PG 조회·금액/대상 대조 후 티켓 무효화와 원장·outbox 기록. `/refunds/{id}/pg-executed`는 관리자 실행 기록을 받는다. `/verify`의 후보는 Toss Sandbox 조회와 Phase 1 좌석 정산을 별도 테스트 플래그로 연결한다. 화면·실 Sandbox 증빙 왕복은 미검증이다. Phase 2 차등 수수료의 내부안은 법률 검토·고지·구매 시점 증빙·검증 후 적용한다. |
| 할인·종이 증빙 | 미확정 할인은 F가 가격 계산이나 화면에 추가하지 않는다. 기존 정책의 할인은 Phase 2다. Phase 1은 수기 좌석별 발급/입장 기록과 관리자 주문 확인을 사용한다. 수령한 종이 티켓은 미사용 확인과 회수·무효화 증빙을 남기고 불명확 시 검토로 보낸다. `ISSUED`, 스크린샷 또는 Sheets만으로 판단하지 않는다. QR과 자동 현장 판매는 이후 범위다. |
| 관리자 | 일반 운영과 SUPER_ADMIN 권한을 구별하고 MFA, 마스킹·사유 기록, PG 실행·승인 제한, 감사 로그를 적용한다. `operational-config.ts`는 통합 브랜치의 테스트 Preview만 허용하며 `auth-access.ts`는 배포 시 엄격 MFA 설정을 요구한다. 초기 관리자 함수는 localhost 전용이다. F가 별도 격리 대상의 초기 등록·복구 경로를 검증할 때까지 관리자 사용자 체험은 열리지 않는다. |

## 통합과 리허설 완료 기준

1. **A 화면과 데이터** — 공연/회차 → mock 본인확인 → 좌석 → 주문 → Toss 테스트 결제 → 확인서까지 브라우저에서 연결한다. 결제 실패·이탈·재진입, 좌석 경합, 종료 상태도 표시한다. `sessionSeatId`와 서버 가격·상태를 사용하고, 실제 좌석 자료의 공개 및 리허설에서 사용할 값은 별도 승인으로 표시한다. 관리자 화면에서 MFA, 주문·결제 조회, 좌석 상태, 환불 접수/승인/PG 실행 기록/검증, 감사·Sheets 결과를 따라갈 수 있게 한다.
2. **F 환경** — 사용자가 접근할 보호 URL 1개와 정확한 SHA, 익명 접근 차단 증거, 별도 `_test` DB와 테스트 전용 Sheet/서비스 계정, 런타임/마이그레이션 권한 분리, 계정 초기화·폐기 방법을 확인한다. 사용자 정보는 합성값을 사용한다. 기존 통합 Preview에 대한 push가 자동 배포를 일으킬 수 있으므로 격리 범위를 확인한 뒤 F에 알려준다.
3. **F 결제** — `NAZIR_RUNTIME_ENV=test`, `PAYMENT_PROVIDER=toss`, 공식 체험 상점 테스트 `gck/gsk`와 실제 테스트 MID의 `TOSS_EXPECTED_MIDS`, 확인된 수단만 사용하는 `NAZIR_PAYMENT_METHODS`, `IDENTITY_PROVIDER=mock`을 검증한다. Toss Sandbox는 제공사 결제창·승인/조회가 실제로 호출되는 모의 승인이다. mock NICE는 앱 내부 대역이다. Toss mock도 별도 내부 대역이다. 보호 Preview는 live 계열 Toss 키를 거부하도록 하고, 실제 보호와 격리 설정은 배포에서 확인한다. 계약 의존 수단, 실 NICE, 웹훅 서명 E-012 및 라이브 승인은 별도 게이트다.
4. **F Sheets와 복구** — D의 Step 9 `6942516` 격리 빌드에서 Google 토큰·헤더 읽기, 마이그레이션 10건, 익명 GET 302 및 기존 단위 테스트 27개를 확인했다는 기록이 있다. 배포 URL 인증 POST와 쓰기·재시도는 대기 중이며 통합 V2 증거와 별개다. 인증된 호출과 이전 enabled 배포의 폐기/차단이 확인된 후, 승인된 합성 주문 한 건으로 `OrdersV2`에 주문→outbox→행과 이벤트 표식 각 1개, 재생 중복 0개를 확인하고 쓰기를 끈다. PostgreSQL이 정본이다. 보호 우회 링크 자동 승인은 거부된 이력이 있으며 기존 보호를 유지한다.
5. **F 통합 판정 / E 독립 QA** — 같은 보호 URL·SHA에서 사용자 고객과 운영자 역할로 성공과 실패를 각각 재현한다. Sandbox 승인/부분·전액 취소, 최소 권한/MFA, 실물 티켓 증빙 시뮬레이션, 좌석/티켓/결제/환불/감사의 일치, Sheets 재시도 및 결제 상태 불명 복구를 확인한다. 증거에는 결과·시각·SHA만 남기고 자격 증명이나 고객 식별값은 기록하지 않는다. 미결 항목이 있으면 체험 가능 범위를 명시한다. 프로덕션과 계약은 후속 별도 승인 대상이다.

## 2026-12-03 KST 후보 실행 기록

- 로컬 Work `4b0ab7e7433f37d2e84d7b80c95b90d155e91a12`는 깨끗한 상태에서 보존했다. 원격 F `f70b3f67fcb78159ac63c4fed97a840164b67c84`가 통합 `188cd74fbe1f49ff730d0774e2c65962605f34c8`를 포함한다. 새 로컬 후보 `track-f/protected-rehearsal-candidate`에 Work의 정본 및 Toss 방어를 `de884c98435f9e5cb82943228589c38710249253`로 적용했다. 문서 충돌은 최신 통합 기록을 보존해서 해결했다.
- F 구현 커밋은 `610e4dcf17b6d3d25ed4be3009a6f5d6432831ff`이고, 마이그레이션의 트랜잭션 및 Windows 검증 픽스처 보완은 `3b85700bbbfa700bf8df5a20b0ba32823a4f1cc5`다. 직전 `dd1c781012b0f7b0010010a171ee4f63c590a362`의 [CI 46908887780](https://github.com/kkkkmini/NAZIR/actions/runs/46908887780)에서 check와 db가 성공했다. 원격 F [CI 47091908945](https://github.com/kkkkmini/NAZIR/actions/runs/47091908945)는 단위 1,257개, PostgreSQL 1,017개와 lint/typecheck/build/bundle/Prisma 검증을 통과했다. PostgreSQL 작업은 기존 합성 mock 주문, 만료, outbox 및 실제 PostgreSQL 논리 백업·복원을 포함한다.
- 로컬 PostgreSQL 16.14 격리 DB에서 Prisma 7.10.1의 `migrate deploy`와 `migrate status`를 실행했다. 18개 모두 적용됐고, 파일과 DB 체크섬의 누락·불일치 및 미완료·중복이 각각 0건이다. 새 마이그레이션의 Windows 체크아웃 SHA-256은 `7b71b3c36165964e64ae210855ad5a22ed66d5a3f360652e298725587fe883fb`다. Prisma validate와 단위 테스트 1,267개(71개 파일)도 통과했다. lint 오류는 0개이며 기존 카탈로그 테스트 경고 1개가 남았다. webpack 빌드와 브라우저 번들 검사(103개 파일)가 통과했다. 기본 Turbopack 빌드는 Google Fonts 글꼴 다운로드 시간 초과로 완료하지 못했다.
- 최종 핵심 PostgreSQL 테스트 28개(3개 파일)가 통과했다. 판매 마감 및 기존 주문 재호출, 승인 예비석과 차단석의 구분, 회수·무효화 증빙과 환불 원장, 합성 mock 주문/결제/만료/아웃박스 및 `pg_dump`·`pg_restore` 후 주문 2건과 티켓 2건을 포함한 데이터 지문 일치를 검증했다. 관리자 계정·MFA, 만료 및 작업 모니터링 집중 검사 29개(3개 파일)도 로컬 DB에서 통과했다. 전체 1,017개 로컬 실행은 통과하지 못했다. 초기 실행은 999개 통과, 18개 실패였으며, 마이그레이션 트랜잭션과 스키마 계약 등록을 수정했다. 두 번째 전체 실행은 996개 통과, 14개 실패, 7개 건너뜀으로 끝났다. 시간 초과와 Windows seed 명령 경로 오류가 있었다. 경로 수정 후 seed 15개가 모두 통과했다. 마이그레이션 복구 재실행은 11개 통과, 2개 실패였으며 두 실패의 보고 원인은 Windows 임시 디렉터리 정리 권한(EPERM)이었다.
- 예비석 마이그레이션은 기존 좌석에 해제 자격을 부여하지 않는다. 자료의 `RESERVE_BLOCKED` 174개(29석 × 6회)는 모두 `PENDING_APPROVAL`이다. 승인 명단과 배포 DB의 회차·좌석 키를 대조하고 영구 제외와 현장 티켓을 확인한 후 해당 차단석만 분류한다. 임의 차단석과 환불 반환석은 해제 대상이 아니다.
- Phase 1은 테스트 환경에서만 `NAZIR_ADMIN_REFUND_LOOKUP_ENABLED=true`와 테스트 MID 허용 목록으로 Toss 읽기 조회를 활성화한다. 검증된 일반 좌석 환불 정산은 별도 `NAZIR_ADMIN_SEAT_REFUND_SETTLEMENT_ENABLED=true`가 필요하다. 종이 티켓 회수·무효화 또는 미수령 확인을 해당 디지털 티켓 ID에 연결해 감사하고, 정산은 기존 원장·좌석·티켓 무효화 경로를 사용한다. 실제 발권부스 회수 및 Toss Sandbox 취소 왕복은 검증 대기다.
- A-1 `fd6d3de7f9b8d0fd992ff5a9c46e0672fbdf7202`, A-2 `f3ce28d16285195339e013465fc07e14e759ae97`를 fetch로 확인했다. 두 브랜치 각각에 대한 Git 병합 사전 검사는 충돌 없이 끝났다. A-1에는 F의 mock 결제 호출이 없고, A-2는 unblock에 빈 JSON을 전송하며 STAFF에게도 해당 동작을 표시한다. 고객 checkout과 관리자 요청·권한 계약 수정을 A-1/A-2에 인계한다. 현재 후보에는 병합하지 않았다.
- Neon의 기존 `nazir-ops-staging`, `nazir-step9-test`, `nazir-preview` 및 해당 브랜치를 읽기 확인했다. 새 후보에 할당된 빈 격리 Neon 대상과 승인된 비밀 주입 경로는 확인되지 않았다. DB 변경 또는 Neon 마이그레이션·권한·복원 실행 증거는 없다.
- Drive에서 기존 주문 연동 TEST 스프레드시트와 `Orders` 탭을 확인했다. `Orders!A1:Z1`에서 사설 runner의 V1 헤더 12개가 순서까지 일치했다. V2 Preview worker용 `OrdersV2` 탭은 확인되지 않았다. 승인된 대상과 서비스 계정이 연결되면 실제 합성 주문 기록, 슬롯/이벤트 marker readback, 재시도와 중복을 실행한다.
- Vercel의 같은 프로젝트에서 F/A-1/A-2 커밋 배포가 확인됐다. 새 브랜치 push의 공유 Preview 격리 및 권한은 확인되지 않아 후보를 로컬에 보관했다. 보호 Preview, 계정/MFA 발급, scheduler/alert 및 전체 브라우저 E2E는 미완료다.

## 2026-12-04 KST — STEP 2 격리 인프라

- Neon `royal-sound-69855694` / `br-orange-glitter-bijq9bhv`의 `nazir_ops_preview_test` (ID 119115)에 PostgreSQL 16.16으로 실제 접속했다. Public 테이블 0개, Prisma 원장 없음. 이 DB에만 runtime·backup CONNECT를 명시하고 PUBLIC CONNECT·TEMP 권한을 제거했다. 두 제한 역할로 다시 로그인하여 CONNECT 가능, TEMP·public CREATE 불가, 역할 상속 없음까지 확인했다. 기존 owner와 Neon 관리 권한은 보존했다. 테이블 권한은 정상 migrate deploy 후 확인한다.
- TEST 시트의 `Orders!A1:L2`를 확인했다. V1 헤더 12개, 첫 데이터 행 공란이다. Vercel Preview 공통 및 Step 9 분기에서 Sheets 서비스 계정 변수 이름은 확인했다. 지정 파일에 대한 계정 권한과 Worker 실행 자격증명은 아직 확인되지 않았다. V1은 일회성 사설 Worker를 사용하며 Preview 쓰기 플래그는 꺼져 있다.
- Vercel 프로젝트 `nazir`에서 후보 branch Preview 설정 13개를 등록하고 메타데이터를 다시 읽었다. Mock 결제·본인확인, DB 카탈로그, CARD, 관리자 엄격 MFA를 지정했다. 후보의 DB 연결은 지정 Neon endpoint·DB·runtime 역할로 제한했다. 기존 통합 브랜치의 V2 Sheets 실행 조건을 그대로 유지했다.
- 후보 branch에만 Git 자동 배포를 끄고 GitHub CI를 실행했다. 첫 후보 `f6a9b8b5e0474cc7e4631f360e87e16adb748644` [CI 47326247683](https://github.com/kkkkmini/NAZIR/actions/runs/47326247683)의 check·db가 성공했다. 배포 이력에서 해당 branch의 Preview는 0건이었다.
- 전용 DB 역할별 연결값은 기존 승인 경로로 주입해야 한다. 후보 Preview에는 runtime 연결, 보호 URL과 애플리케이션의 CSRF·암호화·MFA 키를 branch 범위로 연결한다. 소유자/direct 연결은 사설 마이그레이션 과정에만 주입한다. 마이그레이션과 합성 데이터 등록 후 MFA 관리자, 백업·복원, 실제 Sheets Worker, Scheduler 및 브라우저를 검증한다. Toss Sandbox는 승인된 테스트 MID·키를 별도로 주입한 뒤 검증한다.

## 2026-12-05 KST — Batch A 실행 및 비밀 주입

- 기존 후보 `691ed309f4ca4e227d60d6cedaa891389ee05603`에서 시작했다. 격리 Neon을 다시 조회한 결과 Prisma 이력 없음, public 테이블 0개였다. 후보 브랜치의 Vercel 변수는 비밀이 없는 기존 설정 13개였다. Git 자동 배포 차단을 유지한다.
- 각각 독립적인 난수로 앱의 보안 키 다섯 세트, 관리자 MFA 암호화 키와 Cron 비밀을 생성했다. 키 버전을 포함한 값 12개는 기존 Work Windows 계정에 귀속된 DPAPI 암호문 `.env.rehearsal.dpapi`에 저장했다. Git 무시와 복호화 후 테스트 프로세스 주입을 확인했다. 운영용 키 변경이나 Vercel 업로드는 없었다. 관리자 계정이나 TOTP 등록은 아직 실행하지 않았다.
- 기존 로컬 webpack 빌드를 loopback으로 실행했다. 프로세스 실행부터 TCP 응답 준비 5,553ms. 첫 health 1,195.63ms, 이미 시작한 서버에서 첫 bootstrap 22.20ms. 이후 각 20회에서 health p50/p95 4.78/12.39ms, bootstrap 4.44/9.51ms. 응답의 쿠키와 토큰은 기록하지 않았다. 실제 Preview Cold Start와 주문·결제·관리자 전환은 검증하지 못했다.
- 지정 Neon 런타임 역할로 `EXPLAIN (ANALYZE, FORMAT JSON) SELECT 1`을 5회 실행했다. PostgreSQL 계획 0.016–0.037ms, 서버 실행 0.018–0.065ms였다. 도구 호출 전체는 첫 19,917ms, 이후 4,390–5,872ms이며 인증·연결·도구 전송을 합친 값이다. 앱 연결 시간, 좌석 쿼리 또는 네트워크 병목으로 해석하지 않는다. 변경 근거가 되는 실제 Preview 프로필이 확보되면 주요 단계의 1초 목표를 다시 판정한다.

### 정확한 비밀 입력 대상

| 입력 위치 | 값과 범위 |
|---|---|
| Neon Console → `nazir-ops-staging` → Connect → `ops-staging` → `nazir_ops_preview_test` | 직접 owner 연결을 승인된 사설 프로세스의 `DATABASE_URL_UNPOOLED`에 주입한다. Runtime·backup 연결도 역할별로 분리한다. Owner 연결은 Preview에 등록하지 않는다. |
| Vercel → 프로젝트 `nazir` → Settings → Environment Variables → Preview → Specific Git Branch → `track-f/protected-rehearsal-candidate` | `DATABASE_URL`에 `nazir_ops_runtime` 연결을 넣는다. `NAZIR_APP_ORIGIN`은 보호 Preview의 HTTPS origin이다. 로컬 보안 번들은 Vercel CLI 인증 후 동일 후보 브랜치에만 주입한다. `NAZIR_ADMIN_MFA_KEY`는 사설 초기 관리자 구성에도 동일한 값을 사용한다. |
| Toss 개발자센터 → 개발 연동 체험 상점 → API 키 → 테스트 → 주문서형·결제창형 | 같은 체험 MID의 `TOSS_CLIENT_KEY`(`test_gck_`), `TOSS_SECRET_KEY`(`test_gsk_`), `TOSS_EXPECTED_MIDS`를 동일 후보 Preview 범위에 등록한다. 실제 Sandbox 검증 배포에서만 `PAYMENT_PROVIDER=toss`, `NAZIR_PAYMENT_METHODS=CARD,TOSSPAY`를 지정한다. Mock 배포 설정은 그 전까지 유지한다. 모바일 토스 앱 검증은 실제 지원 기기에서 결제창 이동과 복귀를 관찰한다. |
| Google Cloud Console → IAM 및 관리자 → 서비스 계정 → 기존 승인 계정, 그리고 TEST Sheets → 공유 | 기존 승인 계정이 해당 TEST 문서에서 편집자인지 확인한다. 사설 Worker에 `GOOGLE_SHEETS_CLIENT_EMAIL`·`GOOGLE_SHEETS_PRIVATE_KEY`를 주입한다. `Orders` 탭(567459303)에서 승인 합성 주문을 Worker로 처리하고 쓰기·표식 재조회·재시도를 검증한다. |

직접 접속용 비밀 주입과 후보 배포가 확보되기 전에는 실제 Neon 마이그레이션·seed·백업 복원, 관리자 발급·MFA, Worker, 원격 스케줄러/알림, Toss 승인·조회·취소와 모바일 토스 앱 검증을 완료로 기록하지 않는다. Mock NICE를 유지한다. 계약 전 실제 본인확인은 별도 검토 범위다.
