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
