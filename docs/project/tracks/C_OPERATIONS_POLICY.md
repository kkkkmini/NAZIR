# Track C — Service & Operations Policy / incremental handoff

Date: 2026-11-30 (KST). Reviewed official integration baseline `4162e2b7b082af98cb134bcf1c0014f786154d46` on `claude/nazir-integration`. Sources: docs/project/INTEGRATION_BACKLOG.md, CURRENT_STATE.md, DECISIONS.md, API_SPEC.md, DATABASE.md; Step 6–9 handoffs and integrated admin settlement/refund-request/auth-route and outbox projection. This is a Track C decision record, not canonical DECISIONS/API/schema. Track F owns canonical incorporation, design, tests and implementation. No runtime activation or production approval.

## Approved decisions (user responses, 2026-11-30)

| ID | Priority / dependency | Approved policy | Remaining development gate |
|---|---|---|---|
| Q-003 | P1 F07 | UNKNOWN elapsed offsets 0, 1, 2, 5, 10, 20, 30 minutes; then every 30 minutes until resolved. 10-minute alert; 30-minute review case; immediate alert when performance within 24h. Never infer failure/release seats from elapsed time. | Schedule and alerts/case persistence, dedupe and ownership; scheduler/PG validation. |
| Q-005 | P0 F05 | Initially allow automated verification and admin requery only. Evidence-based manual resolution may be enabled only for SUPER_ADMIN after safeguards and tests; official PG transaction evidence, audit and later automatic re-verification required. Customer screenshots alone insufficient. | Implement safe targeted requery now; manual evidence actions remain fail-closed until verified. Q-015 still pending. |
| Q-038 / E-007 | P1 F07 | Vercel Pro for live sales; expiry, payment recovery and Sheets delivery due-work checks every minute; DB consistency hourly; PG reconciliation daily. Job authentication and overlap safety required. | CRON_SECRET startup requirement, scheduler/monitoring, provider/Sheets gates and separate activation approval. No production activation implied. |
| Q-012 | P0 F04/F05 | Conditional automatic resale: after verified normal refund of unused ticket in a sellable session, invalidate ticket, restore quota and release seat atomically to AVAILABLE. Exceptions/operational holds block resale; do not reopen closed sessions. Ambiguous PG result or USED ticket: no automatic release; retain existing state and escalate. | Wire settlement policy, transactional event sink, review handling. Explicit conditions and locking must be agreed/validated by F; never override seat ownership. |
| E-005 (partial decision) | P0 F04/F05 | Allow full and seat-level partial refunds; preserve unaffected tickets. Ordinary customer-requested refund excludes USED tickets and no-show after start; legal/organizer exceptions separate. Manual customer request via support channel, record request time (not read time), 24h operational processing target subject to legal deadlines. D-007 unchanged: record request, execute via PG admin, verify PG result before local completion. | Fee and precise cutoff NOT approved yet; request-time/gate race, partial cancellation support and legal exceptions need verification. Actual support channel details pending. |
| E-005 (organizer cancellation/change) | P0 F05 / launch | Organizer cancellation: stop sales, notify buyers, refund and apply applicable compensation; force majeure cancellation: full refund; schedule change: offer attendance or refund; major cast/content change: notify and apply applicable refund/compensation rules. Excess payment / fulfillment failure: return affected amount in full. Cancelled session not resold. | Legal criteria/compensation and exceptional USED-ticket refund workflow require separate verification; do not run ordinary settlement kernel on USED tickets. |
| E-005 Phase 2 | P0 scope / later development | User wants legally permissible merchant-favorable cancellation fees but prioritizes implementation simplicity now; differentiated fees MUST be recorded in Phase 2 backlog, including statutory exceptions and settlement accounting. | Phase 1 exact fee/cutoff still open: user chose D (further discussion), not A. Proposed full face-value refund before performance start is NOT approved. |

Prior confirmed D-001–D-016 and adopted constraints unchanged. In particular D-010 paymentKey lookup and existing no-resend recovery safety must be preserved; obsolete orderId query language in Q-003/Q-005 does not authorize changing provider contract. E-012, real PG/NICE and production security remain gates.

## Immediate P0 implementation coordination
- F04: settlement kernel emits provisional REFUND_COMPLETED and REVIEW_SEATS_RELEASED, whereas projection accepts six existing order events only. Define event-time versioned contract with Q-014/E-011; do not ship a guessed production Sheets schema. Approved Q-012 policy can guide conditional resale design. Preserve order PAID for partial refund and all existing ledger invariants.
- F05: request/lookup/settlement kernels exist but live pg-executed/verify and most review actions are not wired. Build trusted provider cancellation evidence and safe targeted requery using existing fencing. Never enable evidence overrides until Q-005 conditions are met. Admin runtime still fails closed pending Q-015; refund permissions remain pending. No arbitrary state updates or external refund from user evidence.
- F07: current relative retry delays differ from approved elapsed offsets. Implement deadline-based due checks without burst catch-up, respecting leases; no timeout-based terminal result. Alerts/cases and delivery are separate from counts-only diagnostics. Exact alert channel and assignee remain open; F can design idempotent internal interface now.

## Pending decisions / proposed only (not implementation authorization)
| Priority | ID | Question / next action | Blocking |
|---|---|---|---|
| P0 | E-005 | Phase 1 exact fee and cutoff. Recommend no fee for pre-start unused-ticket requests; Phase 2 mandatory differentiated fees. | F04/F05 final refund eligibility / settlement policy |
| P0 | Q-015 | Two roles; MFA scope; refund approval/execution vs staff intake; PII access; session/audit. Previous recommendations not yet approved. | F05 production administrator actions |
| P0 | Q-014 / E-011 | Read-only Sheets mirror vs edits; refund/release event visibility; minimal columns/access, operational notes and privacy. | F04 projection/event contract |
| P1 | F06 / Q-014, Q-015 | DEAD alert, requeue authority, retry rules, preserved order/audit/lease, no deletion or data overwrite. | F06 activation |
| P1 | Q-003 / Q-038 / E-007 | Alert delivery and responsibility, job failure detection; provider/host validation. | F07 activation |
| P2 | Q-037 | Canceled/expired order access; read-only vs revocation. | F09 |
| P2 | Q-016 / E-006 | Retention/erasure, statutory records and privacy notices; A-043 encryption already approved. | F09 / launch |
| P2 | Q-035 / Q-013 | Failed request abuse protection. Q-035 success-only counter already approved (A-054), existing 3/session and 5/hour unchanged. | F09 / launch |
| P2 | E-005/E-006/E-008 | Legal notices, support channel, applicable compensation, seller identification and actual PG review requirements. | Launch |

## Frontend / operator notes (approved scope)
- Display payment verification pending, do not tell customers to pay again while unresolved.
- Refund requests via support; identify order and seats, verify requester, record receipt, then approved operator executes PG cancellation and system verifies. Do not expose full personal data in notes or event payloads.
- Refund completion: invalidate affected tickets, retain unaffected ones; clearly display verified amount and remaining seats. Exact customer-facing fee/cutoff wording is pending E-005.
- Alert destination, legal language, retention and final Sheets columns are pending.

## Change log
- 2026-11-30: user approved Q-003 A, Q-005 B, Q-038 A; Q-012 C, partial refund A, support intake A, cancellation/change A; E-005 D with Phase 2 requirement. Recorded as approved vs pending above.
- 2026-11-30: user instructed Track C to prioritize F dependencies and push incremental policy docs. Document-only branch created from official integration HEAD; no canonical or code changes.
