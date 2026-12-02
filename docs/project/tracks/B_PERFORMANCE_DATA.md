# NAZIR — Track B: Venue, Seat Map & Performance Data

- Updated: 2026-11-30 KST
- Status: DISCOVERY COMPLETE (initial source review); awaiting user confirmation of operating data.
- Scope: documentation/data preparation only. No DB writes, schema changes, production seed, SVG implementation, or other track code changes.
- Isolated branch: `gpt/nazir-track-b-performance-data`; snapshot reviewed: `gpt/nazir-integration-step6-7` @ `76e984f7b4150d3421ad86e21006bc06a12e47d6`. Also observed `claude/nazir-integration` @ `dc743bf57c76417a2d0be51c26ae73acaad7c5d2`. These are observed heads, not assertions about subsequent integration.
- Status labels: CONFIRMED (user or explicit existing approved record), OBSERVED (photo/code, not operating approval), DEV_ONLY, PROPOSED, OPEN.

## 1. Source audit

| Source | Finding |
|---|---|
| docs/DATABASE.md §4.1–4.5 | venues, shows, show_sessions, seats, session_seats; stable physical UUID, unique venue+svg_seat_id; final price and status per session; global show sales window |
| docs/DECISIONS.md | E-003 real seat map/ID and E-004 prices/fees remain open; D-006 max 4 per identity per session |
| docs/design/01_IA.md | A1 content, A3-1 sessions, A3-3 seats; U2 development team manages basic data; D3 full cast only, R-D/R-E content/price contract |
| docs/design/reference/LUMINA_SEAT_GUIDE.md and .jpg | independently viewed original JPG (blob 234dbbf335e5fb00adde1a2e2ed429212b5a230e); row ranges match prior transcription. Some reflection/angle; reference only. |
| src/content/nazir.ts; src/content/venue.ts | existing explicit confirmed title 나지르, NAZIR, musical; venue 루미나아트홀/Lumina Art Hall, Seoul, Asia/Seoul; address and other content null |
| prisma/seed.ts | DEV ONLY: VIP A–C 10 each, R D–G 12 each = 78 physical seats; 150000/110000 KRW; 2 relative future sessions, 3h placeholder, 156 session seats. Guard local/test only. |
| src/server/dev/dev-seat-fixture.ts | DEV ONLY same 78 seats/prices, R-G-1 and R-G-12 blocked, simulated sold/held; not real exclusions. |
| src/server/dev/dev-session-fixture.ts | DEV ONLY 11 relative-date sessions and mixed states; no operational dates. |
| src/server/seats/seat-types.ts; src/server/catalog/catalog-source.ts | sessionSeatId for order, svgSeatId for layout; server price/state; staging/production do not use dev fixture. |

## 2. Confirmed information (existing user direction / records)

- Show: 뮤지컬 〈나지르〉 (NAZIR). Venue: 루미나아트홀 (Lumina Art Hall), 서울, Asia/Seoul.
- One venue per show; common physical map, independent session sales state/price; system-owned unique seat IDs. Section base price + individual seat override policy; amounts/sections pending.
- Per-session max 4 per identity (existing policy); no new booking policy decisions.
- Content other than title/genre/venue requires user approval; former venue name is internal only.

## 3. Photo transcription — OBSERVED, not operational inventory

| Row | Left (as viewed on map) | Right | Total |
|---|---|---|---:|
| A | 1–8 | 9–16 | 16 |
| B | 1–9 | 10–17 | 17 |
| C | 1–12 | 13–21 | 21 |
| D | 1–12 | 13–20 | 20 |
| E | 1–13 | 14–22 | 22 |
| F | 1–13 | 14–21 | 21 |
| G | 1–15 | 16–24 | 24 |
| H | 1–16 | 17–24 | 24 |
| I | 1–11 | 12–20 | 20 |
| J | 1–15 | none | 15 |
| Total | 124 | 76 | 200 |

Stage top; aisle between blocks A–I, J continuous; left entrance near B, lower right entrance below J; console left of I/J. Row starts and widths irregular. A13 and a few digits partially obscured by reflection, inferred from consecutive numbering. No evidence of accessible seats, current physical changes, actual dimensions, or sale exclusions. Get current operator approval.

## 4. User questions / required inputs

Round 1 (critical seat inventory):
- Is the reference current? Are all 200 physical seats present, with the above numbering?
- Which seats are excluded (permanent or session-specific), including staff/guest/console/view obstruction? Do they remain visible but unselectable or not appear? Any wheelchair/companion or other special seats?
- Are the two entrances, aisle, stage and console accurate? Do changes affect seat availability?
Round 2 (schedule): actual year/date/time for each session; running time including intermission and ends_at; common sales opening/closing, any per-session cutoff or opening; session-specific differences. Record KST and export offset-aware timestamps.
Round 3 (pricing): uniform or tiers, exact boundaries, base amounts KRW, seat/session overrides, fees/discounts (E-004). No inference from DEV amounts.
Round 4 (content): approved synopsis/tagline, cast/creatives, poster and hero assets, official address and visitor information, age rating, late entry and accessibility, contact and refund policy (coordinate with owners; no unilateral policy).

## 5. Proposed mapping and price preparation (not approved)

- Physical seat draft fields: row_label, seat_number (string), block LEFT/RIGHT (layout metadata only), section_name (approved semantic zone), seat_label, svg_seat_id, physical UUID (assigned only at authorized import). Proposed ID `seat-a-01` for A1, `seat-j-15` for J15; unique within venue, independent of tier, price and session. Preserve physical UUID across layout version changes. No fixture IDs reuse.
- SVG element id equals seats.svg_seat_id; match API svgSeatId. Actual order uses session_seats.id / sessionSeatId, NOT SVG key nor visible label nor physical UUID. Each approved physical seat has exactly one layout key; no duplicate or unrecognized keys; non-seat objects are not selectable. Map shows actual block geometry. Price/state server only; missing/mismatched seats not selectable. Track A owns SVG implementation and frontend, after agreement on geometry + ID conventions.
- Physical seat list includes every verified physical seat; per-session sales inventory separately records approved sale availability/exclusions and final KRW price. For excluded physical seats decide omission vs BLOCKED with integration/Track A, considering display and API semantics; do not silently set zero price or mark available.
- Price precedence proposed: per-session seat override > show-wide seat override > per-session zone base > show-wide zone base; unresolved price is a release blocker. Current DB stores final price only in session_seats; input price table is an authoring artifact, not an assumed new schema. Validate each offered seat has one resolved price. Existing order item sum contract; fee/discount decisions must be escalated before approval.
- Existing schema: show-level sales_opens_at/sales_closes_at; session status and starts_at/ends_at. Independent per-session sales windows are not modeled as explicit session columns in reviewed schema. Escalate if required; no schema change in Track B.
- Special-seat metadata and cast/creatives are not dedicated columns in reviewed core schema; coordinate content / map contract with Track A and integration rather than add fields here.

## 6. Deliverables / status

| Deliverable | Status | Blocker |
|---|---|---|
| Approved show information | partial | other content and official address |
| Per-session dataset | open | actual schedules, duration, sale windows |
| Seat-by-seat list | photo transcription complete; production list open | operator approval of physical inventory, exclusions, zones |
| Price policy table | model confirmed, values open | section boundaries, prices, exceptions, fees |
| SVG/DB mapping spec | proposed | Track A and user approval |
| Open-items list | complete initial version | user/operations confirmation |

Next: discuss Round 1 with user, record dated confirmations here, then schedule, pricing and content. Final approved data export only after verification: unique seat keys, exact counts per row and session, no unresolved price/schedule, no DEV rows, map/API bijection, timezone validation. Integration owner controls import approval and Preview/production execution. No direct DB actions performed.


## 7. Preparation package (draft; 2026-11-30)

### Seat inventory draft (CSV; not importable)
```csv
review_status,row_label,seat_number,block,proposed_svg_seat_id,seat_label,section_name,sale_eligibility,special_seat,notes
PHOTO_DRAFT,A,1,LEFT,seat-a-01,A열 1번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,A,2,LEFT,seat-a-02,A열 2번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,A,3,LEFT,seat-a-03,A열 3번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,A,4,LEFT,seat-a-04,A열 4번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,A,5,LEFT,seat-a-05,A열 5번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,A,6,LEFT,seat-a-06,A열 6번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,A,7,LEFT,seat-a-07,A열 7번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,A,8,LEFT,seat-a-08,A열 8번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,A,9,RIGHT,seat-a-09,A열 9번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,A,10,RIGHT,seat-a-10,A열 10번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,A,11,RIGHT,seat-a-11,A열 11번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,A,12,RIGHT,seat-a-12,A열 12번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,A,13,RIGHT,seat-a-13,A열 13번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,A,14,RIGHT,seat-a-14,A열 14번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,A,15,RIGHT,seat-a-15,A열 15번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,A,16,RIGHT,seat-a-16,A열 16번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,B,1,LEFT,seat-b-01,B열 1번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,B,2,LEFT,seat-b-02,B열 2번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,B,3,LEFT,seat-b-03,B열 3번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,B,4,LEFT,seat-b-04,B열 4번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,B,5,LEFT,seat-b-05,B열 5번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,B,6,LEFT,seat-b-06,B열 6번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,B,7,LEFT,seat-b-07,B열 7번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,B,8,LEFT,seat-b-08,B열 8번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,B,9,LEFT,seat-b-09,B열 9번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,B,10,RIGHT,seat-b-10,B열 10번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,B,11,RIGHT,seat-b-11,B열 11번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,B,12,RIGHT,seat-b-12,B열 12번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,B,13,RIGHT,seat-b-13,B열 13번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,B,14,RIGHT,seat-b-14,B열 14번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,B,15,RIGHT,seat-b-15,B열 15번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,B,16,RIGHT,seat-b-16,B열 16번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,B,17,RIGHT,seat-b-17,B열 17번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,C,1,LEFT,seat-c-01,C열 1번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,C,2,LEFT,seat-c-02,C열 2번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,C,3,LEFT,seat-c-03,C열 3번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,C,4,LEFT,seat-c-04,C열 4번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,C,5,LEFT,seat-c-05,C열 5번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,C,6,LEFT,seat-c-06,C열 6번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,C,7,LEFT,seat-c-07,C열 7번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,C,8,LEFT,seat-c-08,C열 8번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,C,9,LEFT,seat-c-09,C열 9번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,C,10,LEFT,seat-c-10,C열 10번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,C,11,LEFT,seat-c-11,C열 11번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,C,12,LEFT,seat-c-12,C열 12번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,C,13,RIGHT,seat-c-13,C열 13번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,C,14,RIGHT,seat-c-14,C열 14번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,C,15,RIGHT,seat-c-15,C열 15번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,C,16,RIGHT,seat-c-16,C열 16번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,C,17,RIGHT,seat-c-17,C열 17번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,C,18,RIGHT,seat-c-18,C열 18번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,C,19,RIGHT,seat-c-19,C열 19번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,C,20,RIGHT,seat-c-20,C열 20번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,C,21,RIGHT,seat-c-21,C열 21번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,D,1,LEFT,seat-d-01,D열 1번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,D,2,LEFT,seat-d-02,D열 2번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,D,3,LEFT,seat-d-03,D열 3번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,D,4,LEFT,seat-d-04,D열 4번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,D,5,LEFT,seat-d-05,D열 5번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,D,6,LEFT,seat-d-06,D열 6번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,D,7,LEFT,seat-d-07,D열 7번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,D,8,LEFT,seat-d-08,D열 8번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,D,9,LEFT,seat-d-09,D열 9번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,D,10,LEFT,seat-d-10,D열 10번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,D,11,LEFT,seat-d-11,D열 11번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,D,12,LEFT,seat-d-12,D열 12번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,D,13,RIGHT,seat-d-13,D열 13번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,D,14,RIGHT,seat-d-14,D열 14번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,D,15,RIGHT,seat-d-15,D열 15번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,D,16,RIGHT,seat-d-16,D열 16번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,D,17,RIGHT,seat-d-17,D열 17번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,D,18,RIGHT,seat-d-18,D열 18번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,D,19,RIGHT,seat-d-19,D열 19번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,D,20,RIGHT,seat-d-20,D열 20번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,E,1,LEFT,seat-e-01,E열 1번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,E,2,LEFT,seat-e-02,E열 2번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,E,3,LEFT,seat-e-03,E열 3번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,E,4,LEFT,seat-e-04,E열 4번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,E,5,LEFT,seat-e-05,E열 5번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,E,6,LEFT,seat-e-06,E열 6번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,E,7,LEFT,seat-e-07,E열 7번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,E,8,LEFT,seat-e-08,E열 8번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,E,9,LEFT,seat-e-09,E열 9번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,E,10,LEFT,seat-e-10,E열 10번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,E,11,LEFT,seat-e-11,E열 11번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,E,12,LEFT,seat-e-12,E열 12번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,E,13,LEFT,seat-e-13,E열 13번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,E,14,RIGHT,seat-e-14,E열 14번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,E,15,RIGHT,seat-e-15,E열 15번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,E,16,RIGHT,seat-e-16,E열 16번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,E,17,RIGHT,seat-e-17,E열 17번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,E,18,RIGHT,seat-e-18,E열 18번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,E,19,RIGHT,seat-e-19,E열 19번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,E,20,RIGHT,seat-e-20,E열 20번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,E,21,RIGHT,seat-e-21,E열 21번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,E,22,RIGHT,seat-e-22,E열 22번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,F,1,LEFT,seat-f-01,F열 1번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,F,2,LEFT,seat-f-02,F열 2번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,F,3,LEFT,seat-f-03,F열 3번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,F,4,LEFT,seat-f-04,F열 4번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,F,5,LEFT,seat-f-05,F열 5번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,F,6,LEFT,seat-f-06,F열 6번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,F,7,LEFT,seat-f-07,F열 7번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,F,8,LEFT,seat-f-08,F열 8번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,F,9,LEFT,seat-f-09,F열 9번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,F,10,LEFT,seat-f-10,F열 10번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,F,11,LEFT,seat-f-11,F열 11번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,F,12,LEFT,seat-f-12,F열 12번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,F,13,LEFT,seat-f-13,F열 13번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,F,14,RIGHT,seat-f-14,F열 14번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,F,15,RIGHT,seat-f-15,F열 15번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,F,16,RIGHT,seat-f-16,F열 16번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,F,17,RIGHT,seat-f-17,F열 17번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,F,18,RIGHT,seat-f-18,F열 18번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,F,19,RIGHT,seat-f-19,F열 19번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,F,20,RIGHT,seat-f-20,F열 20번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,F,21,RIGHT,seat-f-21,F열 21번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,G,1,LEFT,seat-g-01,G열 1번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,G,2,LEFT,seat-g-02,G열 2번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,G,3,LEFT,seat-g-03,G열 3번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,G,4,LEFT,seat-g-04,G열 4번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,G,5,LEFT,seat-g-05,G열 5번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,G,6,LEFT,seat-g-06,G열 6번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,G,7,LEFT,seat-g-07,G열 7번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,G,8,LEFT,seat-g-08,G열 8번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,G,9,LEFT,seat-g-09,G열 9번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,G,10,LEFT,seat-g-10,G열 10번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,G,11,LEFT,seat-g-11,G열 11번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,G,12,LEFT,seat-g-12,G열 12번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,G,13,LEFT,seat-g-13,G열 13번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,G,14,LEFT,seat-g-14,G열 14번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,G,15,LEFT,seat-g-15,G열 15번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,G,16,RIGHT,seat-g-16,G열 16번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,G,17,RIGHT,seat-g-17,G열 17번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,G,18,RIGHT,seat-g-18,G열 18번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,G,19,RIGHT,seat-g-19,G열 19번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,G,20,RIGHT,seat-g-20,G열 20번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,G,21,RIGHT,seat-g-21,G열 21번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,G,22,RIGHT,seat-g-22,G열 22번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,G,23,RIGHT,seat-g-23,G열 23번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,G,24,RIGHT,seat-g-24,G열 24번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,H,1,LEFT,seat-h-01,H열 1번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,H,2,LEFT,seat-h-02,H열 2번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,H,3,LEFT,seat-h-03,H열 3번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,H,4,LEFT,seat-h-04,H열 4번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,H,5,LEFT,seat-h-05,H열 5번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,H,6,LEFT,seat-h-06,H열 6번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,H,7,LEFT,seat-h-07,H열 7번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,H,8,LEFT,seat-h-08,H열 8번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,H,9,LEFT,seat-h-09,H열 9번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,H,10,LEFT,seat-h-10,H열 10번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,H,11,LEFT,seat-h-11,H열 11번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,H,12,LEFT,seat-h-12,H열 12번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,H,13,LEFT,seat-h-13,H열 13번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,H,14,LEFT,seat-h-14,H열 14번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,H,15,LEFT,seat-h-15,H열 15번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,H,16,LEFT,seat-h-16,H열 16번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,H,17,RIGHT,seat-h-17,H열 17번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,H,18,RIGHT,seat-h-18,H열 18번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,H,19,RIGHT,seat-h-19,H열 19번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,H,20,RIGHT,seat-h-20,H열 20번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,H,21,RIGHT,seat-h-21,H열 21번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,H,22,RIGHT,seat-h-22,H열 22번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,H,23,RIGHT,seat-h-23,H열 23번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,H,24,RIGHT,seat-h-24,H열 24번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,I,1,LEFT,seat-i-01,I열 1번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,I,2,LEFT,seat-i-02,I열 2번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,I,3,LEFT,seat-i-03,I열 3번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,I,4,LEFT,seat-i-04,I열 4번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,I,5,LEFT,seat-i-05,I열 5번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,I,6,LEFT,seat-i-06,I열 6번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,I,7,LEFT,seat-i-07,I열 7번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,I,8,LEFT,seat-i-08,I열 8번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,I,9,LEFT,seat-i-09,I열 9번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,I,10,LEFT,seat-i-10,I열 10번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,I,11,LEFT,seat-i-11,I열 11번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,I,12,RIGHT,seat-i-12,I열 12번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,I,13,RIGHT,seat-i-13,I열 13번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,I,14,RIGHT,seat-i-14,I열 14번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,I,15,RIGHT,seat-i-15,I열 15번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,I,16,RIGHT,seat-i-16,I열 16번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,I,17,RIGHT,seat-i-17,I열 17번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,I,18,RIGHT,seat-i-18,I열 18번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,I,19,RIGHT,seat-i-19,I열 19번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,I,20,RIGHT,seat-i-20,I열 20번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,J,1,LEFT,seat-j-01,J열 1번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,J,2,LEFT,seat-j-02,J열 2번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,J,3,LEFT,seat-j-03,J열 3번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,J,4,LEFT,seat-j-04,J열 4번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,J,5,LEFT,seat-j-05,J열 5번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,J,6,LEFT,seat-j-06,J열 6번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,J,7,LEFT,seat-j-07,J열 7번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,J,8,LEFT,seat-j-08,J열 8번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,J,9,LEFT,seat-j-09,J열 9번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,J,10,LEFT,seat-j-10,J열 10번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,J,11,LEFT,seat-j-11,J열 11번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,J,12,LEFT,seat-j-12,J열 12번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,J,13,LEFT,seat-j-13,J열 13번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,J,14,LEFT,seat-j-14,J열 14번,,UNKNOWN,UNKNOWN,
PHOTO_DRAFT,J,15,LEFT,seat-j-15,J열 15번,,UNKNOWN,UNKNOWN,
```
Validation: 200 rows, 200 unique proposed keys, left 124, right 76. Unknown sale eligibility and special seats intentionally unresolved. No UUIDs assigned. J is continuous; LEFT is a bookkeeping convention only.

### Operator information request (copy and send)

나지르 예매 사이트 준비를 위해 아래 정보를 확인 부탁드립니다. 미정인 항목은 미정으로 표시해 주세요.

1. 좌석: 기존 안내도 A~J열 200석이 현재와 일치하는지, 변경된 좌석 번호/배치, 운영·초청·시야제한·휠체어/동반석 및 회차별 판매 제외 좌석, 출입문/콘솔 위치.
2. 일정: 공연 날짜 및 각 시작 시간, 러닝타임(인터미션 포함 여부), 예매 시작과 마감(회차별 차이 포함).
3. 가격: 전석 동일가 또는 등급별 가격, 등급별 좌석 범위, 회차별 차이, 할인/수수료 여부.
4. 콘텐츠: 공식 공연명, 소개/시놉시스, 출연진/제작진, 포스터와 가로형 이미지 원본, 공연장 공식 주소, 관람 연령, 지각 입장/접근성 안내 및 문의처. 정책은 Track C와 조율.

### Input templates (blank means unknown, not zero)

Show: title=나지르; genre=뮤지컬; venue=루미나아트홀; timezone=Asia/Seoul; slug=; description=; poster=; hero=; address=; age_rating=; cast=; creatives=; runtime_minutes=; intermission_minutes=; sales_opens_at=; sales_closes_at=.

Sessions CSV header: session_key,starts_at_kst,ends_at_kst,sales_opens_at_kst,sales_closes_at_kst,notes
Price rules CSV header: session_key_or_ALL,section_name,base_price_krw
Seat overrides CSV header: session_key_or_ALL,svg_seat_id,override_price_krw,reason
Exclusions CSV header: session_key_or_ALL,svg_seat_id,reason,display_preference
Seat zones CSV header: svg_seat_id,section_name

### Track A handoff (draft)

Use reference JPG, preserve A–I aisle boundaries and irregular row starts; J continuous, console and entrances nonselectable. Do not equate physical left/right with price tiers. Proposed SVG keys above; confirm with F before freezing. Responsive layout must preserve relative seat positions, zoom/pan or equivalent mobile access, labels and accessible keyboard interaction. Never infer availability from SVG; map API svgSeatId to sessionSeatId for purchase. Unknown or duplicate mappings fail closed. Do not publish this draft as real sale inventory.

### Validation checklist for E/F

- Exact approved row counts, unique physical keys and labels; every approved SVG seat matches exactly one physical record.
- Per-session inventory matches approved exclusions; no duplicate session/seat pair; no unresolved prices or DEV IDs.
- KST timestamps explicit +09:00; ends after starts; sales window valid; per-session cutoff contract agreed with F/C.
- Compare each final price to approved rules; check integer KRW and exception precedence; reconcile totals and maximum gross by session excluding blocked/non-sale seats.
- Verify no missing/extra SVG keys, and selection uses sessionSeatId; preview only after F authorization.
- No operational import until user approves actual data and F approves execution.

Status: draft inventory, operator request, input templates, draft A handoff and validation checklist prepared. Actual approval, standalone export, final SVG geometry and current integration contract review pending.

## 8. Standalone draft package
See `b-performance-data/` for seat CSV, show/session/price/zone/exclusion templates and Track A handoff. Reviewed seat-map.tsx, seat-adapter.ts and catalog.ts: API key maps to svgSeatId, API id maps to sessionSeatId; map version/assetUrl exist but reviewed loader does not propagate them. Coordinate with F before live binding. Draft only; no production import or UI changes.

## 9. 2026-12-01 latest production response — supersedes earlier open schedule/price structure
See standalone actual-draft files. Confirmed 2027-02-12 16/20, 02-13 15/19, 02-14 15/19 KST; venue address 서울 종로구 대학로8가길 52, 3층; uniform price amount pending; simultaneous opening date pending, relative cutoff pending. Admission 30 min before, late entry after S#2/S#3/#10; no filming/recording, items/food prohibited (scope pending), parking effectively unavailable. Invitation/walkup planned, allocation pending. 200 photo keys and 1200 pairs validated; no actual inventory approval. See IMPORT_AND_VALIDATION.md. Existing templates retained as blank examples; actual-draft files are current source. A deferred until 12/3. No DB or code changes.

## 10. Current baseline — 2026-12-01 (supersedes earlier tentative values)
12/25 target (time pending), 12/12 internal MVP target, 200 physical planning seats, 6 sessions, 110min incl 10 intermission, cutoff -15min, admission -30min; age preschool prohibited. Order cap 10/no cumulative cap, 7min hold; C owns canonical policy, F changes pending. See b-performance-data current actual-draft files, redacted producer register, visitor copy, manual templates, validator/results and A handoff. Remaining production team: final price, seat exclusions/invitations and actual layout confirmation, approved content/publication scope expected 12/9. D seller/PG/identity prerequisites; A 12/3; F import and contract; E independent QA. No runtime or DB changes.

## 11. 2026-12-02 workbook source supersedes photo geometry
200 numbered seats in both sheets. D21/F22 replace I20/J15; D13/F14 left of central gap. 16 auxiliary seats shown separately and not included. Printed sale counts inconsistent with cell colors; all allocations pending. See b-performance-data/WORKBOOK_SOURCE_AUDIT.md and seat-inventory.workbook-draft.csv. 1200 revised pairs and updated validator; draft PASS, release blocked. No DB changes.

## 2026-12-02 user decision: initial sale uses 기본 sheet
171 white numbered seats are general sale candidates, 29 gray numbered seats initially blocked reserve. Original printed 172/28 disagrees with cell counts. Six sessions: 1026 general candidates, 174 reserve; 16 auxiliary excluded. All final allocations remain UNDECIDED until invitation/permanent exclusions are resolved; initial_sale_plan is a separate authoring field, not runtime DB status. F must map unreleased reserve to BLOCKED with auditable reason; use current authorized admin transition only, never direct DB mutation. Manual per-session release near sellout proposed; remaining general seats <=10 is an unapproved review threshold, not automation. Confirm each candidate safe and suitable for sale, not invitation/permanent exclusion or manually issued, and no live hold/payment conflict. Do not reopen after cutoff or alter other sessions. Same price if sold; disclose any restricted view and agree with C before opening. Exact admin capability/authorization and criteria require C/F coordination. A renders server status, not source color as final availability. No DB/code change outside Track B.

## 2026-12-02 latest production-team update (supersedes price/invitation pending)
Final uniform price KRW 40000; no initial invitation allocation; 기본 sheet retained. 1026 ONLINE / 174 RESERVE authoring allocations, with proposed AVAILABLE / BLOCKED initial DB mapping and 40000 across all 1200 records. RESERVE is an authoring category only; not a DB enum. All review_status remain PENDING_APPROVAL; no live inventory, no automatic release. Separate final permanent-exclusion/safety review and explicit approval still required; no separate walkup seats assumed. No initial invitation does not mean future manual exceptions forbidden. Initial gross ceiling KRW 41040000 before any further exclusions; theoretical all-numbered-seat ceiling 48000000 conditional on lawful/safe reserve release. Opening timestamp, public content, F/E checks and release authorization pending. Do not use older pending price/invitation notes. No runtime or DB writes.

## 12. 2026-12-02 management closure
User approved absorbing Track B into existing Track A. Standalone data preparation complete; remaining responsibilities, latest contract review, verified data and release blockers in [TRACK_B_TO_A_FINAL_HANDOFF.md](b-performance-data/TRACK_B_TO_A_FINAL_HANDOFF.md). B branch preserved, no merge/DB change. Historical task checklists are not current ownership.
