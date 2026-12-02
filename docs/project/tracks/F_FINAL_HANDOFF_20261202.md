# Track F 통합 인수인계 · 2026-12-02 KST

통합 기준은 [`5cc263a`](https://github.com/kkkkmini/NAZIR/commit/5cc263a3fb938bdc9d295638327e27987832a740)이다. `track-f/final-local`은 이 기준에서 분리한 로컬 후보이다. 출시, 데이터 입력, 외부 활성화는 각각의 검증과 승인이 필요하다.

## GitHub 검증과 반영 순서

| 브랜치 | HEAD | 통합 기준 대비 고유 / 뒤처진 커밋 | 처리 |
|---|---|---:|---|
| `track-f/order-limit-10` | `30cb340` | 0 / 5 | 통합 조상, 추가 병합 불필요 |
| `track-f/step6-selective` | `e443198` | 0 / 27 | 통합 조상, 추가 병합 불필요 |
| `gpt/nazir-track-b-performance-data` | `f6c3f7b` | 7 / 84 | 작성 자료 및 검증기 선별 반영 |
| `gpt/nazir-track-c-operations` | `9514a64` | 24 / 55 | C 정본 세 파일 내용 동일, 통합 DECISIONS 유지 |
| `gpt/nazir-track-d-external` | `81eff02` | 3 / 107 | 외부 의존성 현황을 선별 반영, push CI 근거 추가 |
| `claude/elegant-pasteur-i0mjlt` | `604fe6f` | 1 / 128 | CSRF 코드와 회귀 테스트는 `76e984f`에서 동일하게 반영됨 |
| `claude/vigilant-bardeen-h47xhi` | `92d1f43` | 1 / 154 | NFR 초안 고유, E의 부하 시험 계획 참고용으로 보존 |
| `claude/nazir-step6-sandbox-final` | `cdcda36` | 20 / 99 | 선별 반영 이후에도 샌드박스 원본으로 보존. 승인 재시도, 만료, 웹훅 예외, 대사 설계는 제공사 계약과 통합 안전장치 확인 전 적용 보류 |

나머지 비교 대상은 통합의 조상이다. `claude/amazing-noether-2z1zrh`, `claude/epic-ptolemy-vy178w`, `claude/funny-cori-fg2com`, `claude/nazir-step4-handoff-i4nkdl`, `claude/nazir-step6-payments`, `claude/nifty-heisenberg-awbjwi`, `claude/pensive-allen-5djvof`, `gpt/nazir-integration-step6-7`, `gpt/nazir-step7-orders`, `gpt/nazir-step8-admin`, `gpt/nazir-step9-outbox`, `main`. Step 9 브랜치는 기존 Preview 의존성 해소까지 보존한다. 브랜치 삭제는 소유자 확인과 명시 승인 이후 검토한다.

통합 조상과 C 정책을 먼저 확인하고, B 및 D의 해당 문서만 가져온 뒤 F 백엔드 수정을 검증한다. 새로 반영할 때는 원격 tip이 여전히 기준점인지 확인하고, Preview 동작을 D와 조율한 후 한 번에 업데이트한다. A의 화면 변경을 함께 병합하지 않는다.

## CI와 백엔드 범위

- [`30cb340`](https://github.com/kkkkmini/NAZIR/actions/runs/46847894442) 통합 push 성공. Unit 1,189개와 PostgreSQL 1,010개 통과가 기존 기준이다.
- [`7ff2fb3`](https://github.com/kkkkmini/NAZIR/actions/runs/46848923644) 실패. 후속 커밋에서 초기 관리자 테스트 타입, 컬럼 개수 기대값 및 알림 SQL 파라미터 추론 오류를 수정했다.
- [`5cc263a`](https://github.com/kkkkmini/NAZIR/actions/runs/46849777388) 1차는 lint, typecheck, unit 1,191개, PostgreSQL 1,015개 통과. `fonts.gstatic.com` HTTP 500 이후 Turbopack 빌드가 실패했다. [실패 작업 재실행](https://github.com/kkkkmini/NAZIR/actions/runs/46849777388/attempts/2)에서 동일 SHA의 빌드 및 client bundle 검사까지 통과했다.
- 로컬 후보는 응답이 멈춘 내부 알림 전송을 임대 시간의 절반에서 중단하도록 했다. 기존 임대 토큰으로 결과 기록을 계속 보호하며, 수신자가 같은 알림의 재시도를 중복 처리하지 않도록 기존 멱등 키를 사용한다. 실제 수신 채널과 스케줄 연결은 D 승인 후 진행한다.

## 출시 인수인계

| 담당 | 완료 근거 및 남은 조건 |
|---|---|
| B | 기본 좌석 시트 기준 200석 × 6회차, 회차별 일반 판매 후보 171석과 예비 차단 29석, 보조석 16석 제외. 작성 검증 통과. 1,200개 배정이 `UNDECIDED`이며 가격, 예매 시작 시각, 초대석/영구 제외, 판매·공개 승인이 남음. 출시 모드 검증 실패. 배정 확정 후 회차별 `BLOCKED` 매핑과 사유를 검증하고, 사석 개방은 승인된 관리자 전이로 처리한다. 10석 이하는 검토 제안 단계다. |
| C | 주문당 10매와 누적 한도 제거가 통합에 포함된다. 기존 활성 주문 제한과 점유를 유지한다. Phase 1 적격 티켓 전액 환불 및 좌석별 부분 환불 기준 유지. 차등 수수료는 내부안이며 법률 검토·고지·구매 시점 증빙·구현 검증 후에만 적용한다. |
| D 인프라 | 분리된 Step 9 테스트 DB 준비 보고. 스키마 적용, 자격 증명과 보호 Preview 연결, Sheets 서버 읽기 및 합성 주문 쓰기·재시도 검증 대기. Preview 허용 목록 변경은 자동 검토에서 거절됐으며 기존 정책이 적용된다. 실 알림 수신자/채널, 스케줄, 실행 관측, 복원 검증이 남음. |
| D 사업자·외부 계약 | 실제 판매자, 등록과 정산 책임, Toss/NICE 계약과 자격 증명, 서명된 웹훅 또는 제공사가 명시적으로 승인한 대안, 실 단말·결제 수단 검증을 기다린다. PG 취소 증빙·대사 범위와 응답 계약 확인 전 실연동을 보류한다. |
| A / E | A는 홍보 화면과 실제 좌석·회차 표시, 주문당 10매 UI, 체크아웃·운영 화면을 맡는다. E 독립 QA는 A/F 통합과 D 검증이 끝난 뒤 실행한다. F의 회귀 테스트 결과는 E 결과와 별개다. |

12/12 홍보 사이트는 승인된 공개 데이터, A 화면, 빌드 및 공개 승인으로 판단한다. 12/25 예매는 위 조건과 함께 일반 환불의 종이 티켓 증빙 절차, 운영 관리자 초기 등록·복구, 실제 결제·본인인증, 스케줄 및 E 확인이 필요하다.
