# Step 6 + 7 integration candidate

- Parents: Step 6 1e50583646d2768fd3041a3ecc7ddc67ab6dee97, Step 7 5925e44035ff585b4a6d2b597665fbb84d38d8b5; common start f2105eb825641f37b8ae4858e8c950903ebfb664.
- Independent CI evidence: Step 6 run 46401365603 success, Step 7 run 46268600173 success. Combined CI has not yet been verified.
- The Step 7 changes have no file overlap with Step 6 since the common start. The candidate combines the exact Step 7 changed blobs plus targeted changes to payment status authorization, regression tests and API §4.8.
- Shared requireOrderReadAccess checks binding, identity purpose/subject or exact order cookie, fixed expiry and revocation in the read transaction. A different order's payment is denied. Tx3 runs in a separate transaction, then status is reauthorized; no provider call or seat release from polling.
- Tests INT67-01..03 cover confirm → status → confirmation after identity expiry, other order/payment and copied/expired/revoked credentials, and Tx3 through order-cookie polling. Tests are authored, not yet run on this candidate.
- Original Step 6 and Step 7 handoff documents remain historical snapshots. The final result page loader still requires BOOKING; frontend wiring must adopt the read model and keep write authorization separate. Dedicated concurrent revoke/read verification, Step 8 actual refund E2E, full frontend E2E, BOOT-05 flake, Q-003/Q-005/Q-038/E-007 and E-012 remain open. No live webhook, Sandbox, scheduling, schema, or production activation changes.
- Keep the official integration branch and original feature branches unchanged until candidate verification and approval.
