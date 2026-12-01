# Track F — 통합 개발 세션 이전 (2026-12-01 KST)

## 0. 역할 및 실행 방식
새 세션은 NAZIR의 Track F 백엔드 통합 총괄이다. 저장소 kkkkmini/NAZIR, 공식 작업 브랜치 claude/nazir-integration. 기존 승인 범위 F04~F10의 독립 작업은 사용자 재승인 없이 실제 구현, 검증, 커밋까지 진행한다. 조회/계획만 하고 종료하지 않는다. 기능 하나나 CI 시작을 종료 조건으로 삼지 않는다. 큰 작업 묶음으로 진행하고, 도구 호출은 필요한 파일만 소량씩 나누어 실행한다. 도구 오류는 가능한 경우 복구하여 이어간다. 실제 실행 한계나 외부 승인 의존성이 있으면 명시하고 다른 독립 작업을 진행한다. 응답 종료 후 비동기 개발을 약속하지 않는다. CI 사용량 절약을 위해 검증 가능한 변경을 묶어 push한다. 비밀값 출력, main/production 변경, 실결제/비용 발생, 실제 개인정보 파기, 미승인 정책 변경 금지.

## 1. 확인된 기준점
- 2026-12-01 세션 이전 직전 코드 HEAD 6a15a7740d93df1699205ea59a29753109844e8a; CI 46631196946 전체 성공. 이 문서를 추가하는 커밋은 문서 변경이며 별도 CI 상태를 다시 확인한다.
- Step 1~9 코드 병합 완료, 운영 준비 및 기능 연결은 미완료.
- 802dc8d: 환불 승인 API, 감사 로그 승인 금액, PG 실행 기록 전 승인 검사. CI 46628446253 성공.
- b8f2c1c: TOTP AES-256-GCM 계정별 AAD 암호화 및 별도 32-byte key, counter migration, 원자적 재사용 방지. CI DB 5 failures (migration BEGIN/COMMIT 및 CHECK manifest 누락).
- 6a15a77: 두 migration 계약 오류 수정, DB constraint 부정 테스트 추가. CI 전체 성공. 신규 migration을 Preview/Production에 적용했다는 의미가 아니다.
- 74395ab: Q-003 재조회 기본 간격 수정, 환불 좌석 판매 상태 보호, CI 46444606168 성공. 실제 지연 누적 및 판매 상태 변경 경합은 남는다.
- 7d83a34: TOTP primitive, 주문 생성 요청 limiter, CI 46443151401 성공.
- 최신 테스트 개수는 실제 해당 SHA CI 로그에서 확인; 이전 수치 합산 금지.

## 2. 다음 개발 순서 및 완료 기준
### F05 (즉시 재개)
- 현재 src/server/admin/session-store.ts loginAdmin/requireAdminInTx 및 auth-route.ts, app-deps.ts 는 password-only local/test gate. MFA 암호화/카운터 primitive만 연결된 상태가 아니며 staging/production 관리자 인증은 fail-closed.
- password 검증 후 admin row lock, DB clock, consumeAdminTotp, session INSERT mfa_verified_at, audit를 하나의 트랜잭션으로 연결. 카운터 소비와 세션 발급 원자성, 동시 재사용, 계정 비활성화/비밀키 교체 경합, 실패 rollback, 세션 검증 테스트. 기존 local/test 경로의 호환성과 production fail-closed 유지. 모든 admin route의 gate 일관성 확인. MFA 키 설정/등록/복구/세션 폐기/로그인 제한까지 구현 및 검증 후에만 runtime 활성화 검토. 실제 키 생성/등록을 운영 환경에서 수행하지 말 것. 미정 MFA 세부 제한 정책은 별도 표시.
- refund-verification.ts approveRefund와 recordPgExecution 연결됨. 승인 로그가 동일 요청/금액에 구속되며, 최고 관리자만 승인/PG 실행 기록. 승인 전 PG 실행 금지. 승인 후 철회/외부 PG 실제 실행 경합 및 API 명세·감사 정책 추가 검토.
- refund-lookup.ts는 서버 provider 관측과 취소 ID 선택만 구현, 실제 HTTP verify/settlement 미연결. fresh provider lookup outside DB tx, fresh auth inside, quota->order->payments->refunds->seats/holds/tickets lock 순서 준수. settlement.ts + appendSettlementEvent 연결. 잠금 역전 금지. 고객 입력을 PG 사실로 사용 금지. 일반 SEAT 환불에서 종이티켓 미사용/회수 검증과 접수 시각/공연 시작 기준 필요. 애매하면 review, 재판매 금지. 자동 재판매는 안전성 검증 전까지 BLOCKED. 결제 초과 환불과 일반 환불 분리.
### F04/F06
- 누적 settlement snapshot, atomic REFUND_COMPLETED/REVIEW_SEATS_RELEASED 이벤트, V2 22-column Sheets reader/writer/transport 구현. 기존 pilot v1 기본 유지. 실제 settlement API 연결, 초기 생산자 snapshot, 기존 이력 migration/replay, 부분 환불/중복/순서 테스트. 기존 SENT marker나 원본 event 임의 수정 금지.
- DEAD list/retry API 및 immutable audit 구현. 이전 cycle 기록은 전체 시도 이력이 아님. approved 8-attempt policy 상수는 실제 pilot worker 적용 안 됨. retry backoff 1,2,4,8,16,30,30분, lease fencing, predecessor ordering, 원본 이벤트 불변, attempt history, incident closure 검증. 운영 Sheets 활성화 금지.
### F07/F09
- Q-003 기본 delay [0,60,60,180,300,600,600,1800] 초: 정상적으로 제때 실행될 때 elapsed 0,1,2,5,10,20,30분 이후 30분. 처리 지연 drift를 절대 elapsed anchor와 비교. 10분 alert, 30분 review, 24h 이내 공연 즉시 alert는 아직 미완료. UNKNOWN 임의 실패/좌석 해제 금지.
- expiry/recovery/Sheets 매분, consistency hourly, PG reconcile daily 정책. 내부 cron auth/중복 실행 안전성, runtime 설정 검증; 실제 schedule 활성화는 별도 승인. CRON_SECRET 및 외부 notification 채널 미확정/미검증.
- Q-035 IP 120/10min, BOOKING 10/min 독립 요청 counter 구현. malformed/failed 포함 범위와 rollback 밖 persistence, 429 및 경합 테스트 필요. 기존 성공 생성 제한 유지. 관리자 IP 60/10min, email 5/10min. Q-037, 판매 상태, 좌석 polling, 접근권한 및 PII retention 설계 검증. 실제 파기 금지.
### F08/F10
- Track G 최신 결제 안정화 branch/commit 확인, 미푸시 작업 보호, 계약 충돌 해결. E-012 Toss 웹훅 서명키 미발급, unsigned fallback 금지. 실 PG 결제/취소 및 NICE 테스트는 승인된 D 환경에서만.
- 통합 회귀 CI exact HEAD, API_SPEC/DATABASE/DECISIONS/CURRENT_STATE/INTEGRATION_BACKLOG 갱신. Track A 프론트, B 공연/좌석 데이터, D 실연동, E 독립 QA 인수인계. C 정책 최종 handoff 복사됨. Step9 Preview 의존 브랜치 및 고유 작업 보존. branch delete, main merge, production deploy 금지. Go/No-Go 별도.
## 3. 정본 및 도구
읽기: docs/project/HANDOFF.md, INTEGRATION_BACKLOG.md, CURRENT_STATE.md, docs/CLAUDE_HANDOFF.md, docs/project/tracks/C_OPERATIONS_POLICY.md, C_LAUNCH_LEGAL_DRAFT.md, docs/API_SPEC.md, DATABASE.md, DECISIONS.md. 오래된 스냅샷보다 최신 실제 코드/CI/확정 정책 우선. 법률 문서는 검토용 초안.
GitHub connector fetch_commit, fetch_file, fetch (REST git trees/commits/actions/runs), create_tree, create_commit, update_ref(expected_sha, force:false) 사용 가능. 도구의 정확한 schema 확인 후 사용. CI push history GET /repos/kkkkmini/NAZIR/actions/runs?branch=claude%2Fnazir-integration&per_page=5, fetch_workflow_run_jobs 및 fetch_workflow_job_logs. PR workflow lookup은 push CI 근거로 쓰지 않는다. 한 호출에 전체 파일 조회하지 말고 필요한 파일만 소량 요청. 작업 전 remote HEAD 확인 및 concurrent update 방지. 도구 환경에 따라 로컬 테스트 불가능할 때 CI로 검증하며 미실행을 명시한다.

## 4. 중요한 운영 정책 요약
7분 점유, 동일 회차 4석, 원자적 좌석 확보, 결제 UNKNOWN 보호. Phase1 공연 전 미사용 티켓 원금 환불, 좌석별 부분 환불, 최고 관리자 승인 및 PG 실행, trusted PG 확인 후 원자적 정산. Phase2 차등 수수료 별도. 종이티켓 우선, QR 후속; DB ISSUED만으로 미사용 증명 아님. 관리자 개별 계정 MFA 필수, idle30분/absolute12시간, 감사 로그 및 최소권한. Sheets는 비동기 read-only mirror, DB 정본, PII 미전송. 판매 종료 목록 유지, 매진/일시품절/중단/취소 구별. 카카오페이 우선 고려하되 출시 필수 아님; 주요 카드 5개 이상 + 간편결제 1개 실환경 검증. 실제 판매자 계약 및 법률 검토 미완료. 사용자에게 재승인 요구하지 말고, 기존 확정 정책으로 독립 개발을 진행한다.
