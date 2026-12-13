# NAZIR — Customer track handoff

## 2026-12-08 KST — initial checkpoint
- Read F_PARALLEL_TRACKS_20261208.md and F_MANUAL_TRANSFER_RESUME.md at remote SHA 4c02d1015f64f79cb59330c5008d04982b8ff68a.
- Customer and integration HEAD at inspection: 4c02d1015f64f79cb59330c5008d04982b8ff68a. CI customer 48041908621 and integration 48041900465, both check/db completed successfully. These results apply to the inspected SHA, not subsequent documentation commits.
- Last deployed protected integration Preview per checkpoint: 03e2d485829118897b06f8dd7f25c05641bf30ce, CI 48039217537, READY dpl_6R2JM3TsJsHDSt12pZPj6zSKYFD6; not independently rechecked in Vercel during initialization.
- Preview: https://nazir-git-track-f-manual-transfer-launch-kkkkminis-projects.vercel.app/
- No product changes, deployment, merge, environment modifications or real transfers performed. Await owner customer feedback; reproduce, fix within customer scope, test, and report exact SHA/CI to integration coordinator.

## Acceptance and unresolved verification
- Session -> seats (wish only; no hold before auth) -> Kakao -> selected seats recheck -> name/phone/payer entry -> order -> 10 min deposit window + 10 min report-only window -> timely report protects seats -> verified administrator approval -> tickets -> same-account lookup.
- Real Kakao login/callback, seat restore, complete browser flow, time boundary behavior, ticket lookup, mobile/desktop UX, error recovery and performance not yet independently verified.
- Report is not payment or booking confirmation. Kakao login is not verified legal identity/phone. Never make real transfers; synthetic test only. Preserve design and legacy flows.
- Coordinate shared APIs, schema, refunds, expiration and policy with integration/admin owner. No child branch deployment or secret copying; only tested integration branch deployed by coordinator. No launch until release gates pass. Target 12/12 development, 12/13 full user QA, 12/14 conditional launch.

## 2026-12-08 KST — customer flow implementation
- Parent customer HEAD 8f465301e2e0f983bda9ab6da5d203714843485b, CI 48043362891 success. Integration HEAD 4c02d1015f64f79cb59330c5008d04982b8ff68a, CI 48041900465 success. Existing protected Preview 03e2d485829118897b06f8dd7f25c05641bf30ce.
- Prior live QA on that deployed SHA: Kakao return restored seats, wrong phone rejected, synthetic order created, same-session active-order check prevented duplicate, list/detail loaded, synthetic report persisted across reload. Reproduced legacy payment wording and missing recovery action. Countdown observed, boundary waiting stopped at user request.
- Customer batch: recheck seat availability/price before contact, skip repeated seat screen, default payer to buyer, field validation, tab-scoped short-lived contact draft, synthetic account instructions, persistent-order recovery from detail, state-aware list and detail, serialized status polling. Existing booking claim, server order checks, read authorization and CSRF remain authoritative.
- Contract for integration: existing same-subject LOOKUP and BOOKING reads continue through GET /api/v1/orders/{id}. Report still requires BOOKING and the same subject, so customer UI resumes the existing order through a BOOKING Kakao claim. Verify cross-device recovery and different-subject denial for both GET and report. For recovering the payer name on another device, provide the existing encrypted deposit sender name in the owner-only order detail projection, with PII erasure behavior; exclude from list and restricted order-access views. Production bank instructions need approved server-supplied bank name, account, and beneficiary scoped to the manual mode. No real account in this branch.
- Integration verification before release: new deployed build, real Kakao callback, changed seats during callback, cross-device lookup-to-booking claim, report-only and expiry edges, report response loss, same-subject/other-subject scenarios, expired seat release, protected hold after timely report, verified approval and ticket, desktop/mobile accessibility and 500 ms / 1 s performance goals. Keep the child branch undeployed.

## 2026-12-08 KST — customer reassurance UI
- Baseline customer and integration 754fa68f3ae48baa960aeaa88c8d817c11116951; prior integrated CI 48049855248 reported success. Owner requested pre-feedback UX polish, especially waiting after manual deposit report.
- Code review found reported-state copy limited to one sentence. Added four-step status, server-recorded report time, last status check, manual refresh, no duplicate transfer/report instruction, same-account return guidance, support link, and clearer order summary/deposit timer and copy actions. Reused theme tokens and existing routes; no new API, policy, dependency, schema or account details. Stale read is explicitly marked; no promise of review SLA or notifications. No browser/local test performed in this session; require matching CI, integration CI and protected Preview desktop/mobile QA before calling this deployed. Verify layout, status accessibility, stale response, paid transition and actual support policy. Other release blockers above remain.

## 2026-12-10 KST — customer design implementation
- Owner approved the interactive flow: seat-page Kakao prompt, four visible steps, real seat map on contact and transfer, compact independent amount/account copy, deposit deadline warning and report-only state, reported reassurance, branded confirmation and per-seat mobile ticket UI. Owner selected mobile admission instead of physical-only confirmation; physical ticket design is separate. QR scan, duplicate-entry prevention and physical printing are explicitly a later track; no fake QR or admission authorization.
- Base integration cef327135931349a89016d66da10b31a7726f3b1, CI 48292102081 success; previous customer HEAD db88dbefdf746b5e3a74bbe9512e83edca87fd2a is ancestor. Customer changes are based on latest integrated admin code without editing admin/API/schema. Modal invokes existing Kakao redirect and existing claim, not a fake OAuth popup; no hold before order. Actual map uses latest API seat keys and existing layout. Preview remains synthetic. Existing recovery and server validation unchanged. Legacy PG confirmation copy retained.
- Mobile ticket panel uses only server confirmation ISSUED/USED tickets with ticket numbers; no barcode, real QR, admission claim or scanner. Refund/used state depends on existing backend status. Customer cancellation, refund actions, cross-device sender projection, production bank config and actual admission remain coordinated work. No live account or operating policy changed.
- New exact SHA is the commit containing this entry. Require CI and integration deployment/browser QA (desktop/mobile modal, callback, seat change, contact map, 10/20 minute edges, state refresh, paid and partial refund). No local/browser tests in this connector turn; do not claim deployed until verified.

## 2026-12-11 — refund UX preparation (not live cancellation)
- Owner reviewed customer booking flow and declined Kakao name/phone scopes due to business registration requirement. Keep manual contact fields. Base integration 4af9c42ac459a42ea606c269f1deee093ff29265, CI 48570810917 success; previous customer c7ef2899e8917ce54cdd10e2f7b8f72c6197e143 is incorporated.
- Exact common contract F_CUSTOMER_REFUND_CONTRACT_20261210.md re-read: endpoints, policy and immediate seat return not implemented; do not call proposed endpoints or use proposed tariff as live policy. New gated /orders/refund-preview UI uses synthetic order, actual venue map, independent item selection, optional reason, synthetic bank fields, illustrative quote, explicit native confirmation dialog, status simulation and per-seat retained/void display. No account persistence/network submission, no real order mutation, no DB/API/backend changes. No live customer refund action exposed.
- Order list only shows server-provided VOID vs ISSUED/USED ticket counts; does not infer payout. Real refund history and actions await finalized shared API. Review with existing protected preview after CI/merge. Browser QA not performed in this connector turn.

## 2026-12-11 — customer management and ticket UX integration candidate
- Owner approved management structure, design details remain open. Base f71668543a2f0e0b1815c3dd5ec2684eca1c9c7f includes latest independent A43 admin changes; customer c26fc03b1b392920a302728eae9c17de1d0948af is ancestor. Added manual-transfer cards and page-scoped status filters, direct server-authorized /orders/{orderId}/tickets route, issued/used per-seat carousel with arrow, dot, seat list and horizontal touch gesture. Existing detail now links to ticket route, displays void seats separately and never infers payout. Legacy PG list kept when manual mode absent. No new identity scope, QR, entry, printer, DB, policy, admin or live refund endpoint changes.
- Customer refund is still isolated at /orders/refund-preview; common contract explicitly blocks live calls. Real detail has honest support path, not fake request button. Stale transfer read disables copy/report and warns against sending; server rules unchanged. Cross-device payer projection, early cancel/refund lifecycle, actual refund history, operational configuration and browser QA remain launch gates. Filter counts limited to returned page, no global count promise. CI and protected preview verification required before integration. No local or browser test executed in this connector turn.

- Follow-up: explicit router.refresh for list and ticket views, distinguish original seat count on non-PAID orders, fail closed on missing confirmation for manual orders. No policy/backend changes.

## 2026-12-13 — customer landing content and asset handoff

| Content or asset | Source and replacement |
| --- | --- |
| Logline and synopsis | [Official work page](https://www.nazir.cloud/about/work). Text lives in `src/content/nazir.ts`. |
| Show-wide cast and production credits | [Official cast](https://www.nazir.cloud/people?tab=%EB%B0%B0%EC%9A%B0) and [official team](https://www.nazir.cloud/people). The cast IDs in `src/content/nazir.ts` identify the corresponding portrait slots. |
| Cast portraits | Awaiting approved photography. Add portrait WebPs under `public/nazir/` and set their paths by cast ID in `src/content/nazir-assets.ts`. The layout uses a 3:4 crop and displays name and role before photos arrive. |
| Director’s letter | Two original 1268 × 1691 WebPs exported from the [official greeting page](https://www.nazir.cloud/about/greeting). Stored as `public/nazir/about-letter-1.webp` and `about-letter-2.webp`. Replace these with approved originals of the same ratio or update the displayed dimensions to match. |
| Existing poster | `public/IMG_4489.jpeg`, retained. Its path is in `src/content/nazir-assets.ts`. |

- The official work page lists approximately two hours including intermission. The ticket site retains the approved 110 minutes including a 10-minute intermission. The official production schedule lists February 12–13 while the official work page and ticket site list February 12–14. Ticket site dates and the server catalog remain authoritative for this change. No price, session or payment configuration was edited.

## Customer programme layout and source additions

- Praysound story slides 1–7 are the original 1268 × 1585 WebPs from the [official Praysound page](https://www.nazir.cloud/about/praysound), stored at `public/nazir/about-praysound-1.webp` through `about-praysound-7.webp`. Replace these with approved originals and update the dimensions in `src/content/nazir-assets.ts` if the aspect ratio changes.
- The [official characters page](https://www.nazir.cloud/about/characters), [production schedule](https://www.nazir.cloud/process/schedule), and [staff list](https://www.nazir.cloud/people?tab=%EC%8A%A4%ED%83%AD%EC%A7%84) supply the six character descriptions, ten selected production milestones and 19 staff names in `src/content/nazir-programme.ts`. The public production dates in that timeline are distinct from the server-backed ticket catalog.
- Use the existing cast IDs when adding approved portraits. The card shows role and actor before the portrait is supplied, and uses a 3:4 crop when a portrait is configured. The Praysound slides and the director's letter open inside the ticket site.

### Cast photo layout preview

- `public/nazir/cast-lighting-preview.webp` is an original generated image of empty stage lighting. It is reused as a labeled temporary visual in the 3:4 role and ensemble layouts.
- Add each approved portrait under `public/nazir/` and set its path in `castPortraits` in `src/content/nazir-assets.ts` using the ID from `src/content/nazir.ts`. Supplying a portrait replaces that slot and its temporary-image label. Remove the shared visual once every slot has approved photography.
