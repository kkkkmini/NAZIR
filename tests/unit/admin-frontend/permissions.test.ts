import { describe, expect, it } from "vitest";
import { adminCan } from "@/server/admin/session-policy";
import { can, type Capability } from "@/components/admin/model/permissions";

const CAPS: Capability[] = [
  "READ", "BANK_RECEIPT_READ", "BANK_RECEIPT_RECORD", "BANK_RECEIPT_APPROVE", "SEAT_BLOCK", "SEAT_UNBLOCK", "PAYMENT_REQUERY", "REFUND_REQUEST", "REFUND_VERIFY", "REFUND_WITHDRAW", "REVIEW_GENERAL", "OUTBOX_RETRY",
  "REVIEW_WITH_EVIDENCE", "ADMIN_MANAGE", "REFUND_RECORD", "REFUND_APPROVE", "REFUND_EXECUTE", "SALES_CONTROL", "CATALOG_EDIT", "PII_REVEAL", "AUDIT_READ",
];

describe("admin UI permission mirror", () => {
  it("matches the server adminCan matrix for every role and capability", () => {
    for (const role of ["STAFF", "SUPER_ADMIN"] as const) {
      for (const c of CAPS) expect([role, c, can(role, c)]).toEqual([role, c, adminCan(role, c)]);
    }
  });
  it("fails closed for unknown roles", () => {
    for (const c of CAPS) expect(can(undefined, c)).toBe(false);
  });
  it("keeps SUPER_ADMIN-only actions away from STAFF", () => {
    for (const c of ["PII_REVEAL", "REFUND_APPROVE", "REFUND_RECORD", "SALES_CONTROL", "ADMIN_MANAGE"] as const) expect(can("STAFF", c)).toBe(false);
  });
});
