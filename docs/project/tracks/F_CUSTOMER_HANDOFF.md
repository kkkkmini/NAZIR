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
