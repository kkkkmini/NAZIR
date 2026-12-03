# NAZIR — Track B 종료 및 기존 Track A 인수인계 (2026-12-02 KST)

## 1. 관리 책임 변경
사용자 승인: 별도 B 관리 세션 종료, 이미 존재하는 GPT Track A에 프론트엔드 관리 + 공연 데이터 관리 통합. Claude는 실제 프론트 구현 담당. B의 독립 준비 단계 완료이지 운영 출시 완료가 아님. 새 세션 불필요. 기존 B 브랜치/문서/원본 보존; 브랜치 병합 및 통합 정본 갱신은 F와 협의. 이 커밋은 관리 인수인계 기록이며 다른 세션에 자동 전달되지 않음.

## 2. 현재 기준 데이터 (이전 초안·질문보다 우선)
- 공연: 창작 뮤지컬 나지르/NAZIR, PRAY SOUND, 루미나아트홀 서울 종로구 대학로8가길 52, 3층.
- 2027-02-12 16:00/20:00; 02-13 및 02-14 15:00/19:00 (KST). 110분, 인터미션 10분 포함. 객석 -30분, 온라인 마감 -15분. 미취학 아동 입장 불가.
- 12/12 내부 MVP 목표, 2026-12-25 유료 예매 오픈 목표(시각 미정, 출시 승인/사업자/PG/NICE/QA 선행). 모든 회차 동시 오픈.
- 엑셀 final_250407 기본 시트, A~J 200 번호석, 일반 판매 후보 171/사석 29, 보조석 16 초기 제외. 초대석 별도 배정 없음, 6회 1026 ONLINE/174 RESERVE. 영구 제외·안전 검토와 실제 판매 승인 전까지 authoring draft. 사석은 매진 임박 시 회차별 추가 개방, 10석 이하 검토 기준은 제안일 뿐. 자동 개방 금지. 가격 전석·전회차 40000 KRW, 예매 수수료 0, 할인 Phase 2. 초기 매출 상한 41040000 KRW, 전 번호석 48000000 KRW 조건부.
- 주문당 최대 10매, 누적 한도 없음, 동일인 동일회차 활성 주문 1건, 7분 비연장 점유 및 남용 방지 유지. C 정본 우선. 수동 실물 티켓/현장 운영; QR·자동 발권 Phase 2. 환불 C 정본만 사용. 결제수단/판매자 정보는 D의 확인된 결과만 노출.
- 지각 입장 S#2 시작(1막 5분), S#3 시작(1막 10분), #10 종료(2막 5분). 촬영·녹음 금지, 물품/음식물 반입 금지, 주차 어려움. 현장 매표소 -60분, 확인서 수령 등은 제안 상태.
- 자료 공개 범위/포스터/시놉시스/출연진 확정 예정 12/9. 연락처와 미승인 실명은 Git에 재기록하지 않음. 제작진 폼·엑셀 원본은 기존 B 대화에 보존, 필요 시 사용자에게 해당 파일 전달 요청.

## 3. 정본 파일 사용법
이 폴더의 show.actual-draft.json, sessions.actual-draft.csv, seat-inventory.workbook-draft.csv, session-inventory.actual-draft.csv, pricing.actual-draft.json, operations.actual-draft.json, content.actual-draft.json, TRACK_A_LAYOUT_HANDOFF.md, WORKBOOK_SOURCE_AUDIT.md, VISITOR_AND_CONFIRMATION_COPY.md, IMPORT_AND_VALIDATION.md, validate-data.cjs가 인수인계 자산. 기존 photo-draft CSV 및 이전 기록은 역사 자료. Workbook 키 D21/F22 존재, I20/J15 없음. SVG key -> API key; 주문에는 sessionSeatId(UUID)만 사용. UI 상태/가격 서버 정본. RESERVE는 authoring category, DB status BLOCKED. 실제 운영 import 전 승인 필수.

## 4. 최신 통합 코드 제한적 확인
검토한 F 정본: claude/nazir-integration @ a048949b5734855106fa60df80d229504a9cea28 (2026-12-02 관측). prisma/schema.prisma: maxSeatsPerOrder default 10, historical nullable seatLimit, svgSeatId unique per venue, seatMapVersion/AssetUrl, show-level sales window. create-order.ts MAX_SEATS_PER_REQUEST=10, SQL uses starts_at > now() not 15-minute cutoff; F must check catalog/payment-start/hold/close semantics end-to-end, no UI-only enforcement. Not a full audit of quota migration or test pass.
- POST /api/v1/admin/session-seats/[id]/unblock exists; seat-mutations.ts locks seat, rejects sold ownership/live ACTIVE or CONFIRMING holds, idempotent transition BLOCKED->AVAILABLE and status/audit logs. seat-route.ts requires admin permission, CSRF/session and allowPasswordOnly gate. Generic unblock has no reserve category/eligibility/near-sellout or cutoff gate, no reason payload; do not assume production admin availability/MFA compliance. F/C must ensure authorized reserve-only workflow, safety/visibility, no offline issued/ineligible seats, cutoff, audit reason; E tests. Existing implementation is reusable, not approval to expose action.
- C_POLICY_CHANGE_20261201.md: 10/order no cumulative cap; Phase 1 eligible unused full-price refund, differentiated fee calculation/settlement Phase 2, legally unvalidated schedule not publishable; manual preallocated offline inventory must not overlap online. F/C reconcile any residual online stock handoff after cutoff with payment/hold closure.
- No integration code, schema, DB, production config or branch merge changed. No CI or Node CLI execution claimed.

## 5. Outstanding owners / acceptance
A (existing GPT session): own source data edits and validator/CLI, coordinate Claude, confirm price/seat data display, SVG geometry from workbook, content assets/publication approval and final open time with user, stage copy, verify map key/version and server status; distinguish proposed from confirmed. A starts 12/3. No fake data or checkout enabled from draft.
C: confirm manual reserve opening criteria and safe eligibility (including permanent exclusion/sightlines), onsite procedure and refund/customer disclosure.
D: actual seller, business/PG/identity live readiness; no unverified payment method claims.
F: own canonical integration of Track B docs/data (review changes before merging/cherry-picking; do not merge stale backend baseline blindly), DB contract/importer/preview/production with separate approval, cutoff enforcement, admin reserve workflow, check new quantity policy end-to-end. Preserve history/IDs, never reset sold/held.
E: independent system QA, 200x6 mapping, 40000 price, block/unblock, cutoff, 10/order & repeat purchase, manual/online collision, preview/release gates.
User: opening hour, final approved content and publication scope, safety/permanent exclusions and release approval. No requirement to re-request already confirmed price/initial invitation count.

## 6. Verification and closure
Latest data function re-executed against fetched Git contents: draft PASS, 200 physical seats, 6 sessions, 1200 pairs, 1026 ONLINE, 174 RESERVE, no structural errors; release FAIL as intended (opening timestamp, allocation/physical approval, content, release authorization). In this session the uploaded workbook was reopened and OOXML cells/fills independently checked: 171 white/29 gray basic, 178 white/22 gray alternate, same 200 numbered cells; SHA-256 matches source audit. Node CLI/CI and DB execution remain transferred tasks. B standalone management closed after user transfers handoff; branch preserved for F. Do not represent publication or deployment as complete.
