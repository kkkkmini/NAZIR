-- DRAFT — NOT a Prisma migration, NOT applied anywhere shared (Step 6, 2026-11-29).
-- Reconciliation checkpoint + findings for src/server/payments/reconciliation/sql-store.ts.
-- To adopt: the integration session copies this into prisma/migrations/<timestamp>_payment_reconciliation/migration.sql,
-- adds the models to schema.prisma and the manifest, and applies it per environment. Tested only on an isolated local
-- test database (tests/contract/schema/payment-reconciliation.test.ts applies this file to its own clone).

CREATE TABLE "payment_reconciliation_state" (
    "name"         VARCHAR(50)  NOT NULL,
    "until"        TIMESTAMPTZ(6) NOT NULL,
    "in_progress"  JSONB,
    "lease_until"  TIMESTAMPTZ(6),
    "updated_at"   TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "payment_reconciliation_state_pkey" PRIMARY KEY ("name"),
    CONSTRAINT "payment_reconciliation_state_name_ck" CHECK ("name" ~ '^[a-z][a-z0-9_]{0,49}$'),
    CONSTRAINT "payment_reconciliation_state_progress_ck" CHECK (
      "in_progress" IS NULL OR (jsonb_typeof("in_progress") = 'object' AND "in_progress" ?& ARRAY['from','to','after']))
);

CREATE TABLE "payment_reconciliation_findings" (
    "id"                   UUID NOT NULL DEFAULT gen_random_uuid(),
    "dedupe_key"           VARCHAR(120) NOT NULL,
    "finding_type"         VARCHAR(40)  NOT NULL,
    "status"               VARCHAR(20)  NOT NULL DEFAULT 'OPEN',
    "provider"             VARCHAR(20)  NOT NULL,
    "transaction_key"      VARCHAR(64)  NOT NULL,
    "provider_payment_id"  VARCHAR(200) NOT NULL,
    "merchant_payment_ref" VARCHAR(64)  NOT NULL,
    "payment_id"           UUID,
    "order_id"             UUID,
    "detail"               JSONB NOT NULL DEFAULT '{}'::jsonb,
    "created_at"           TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "resolved_at"          TIMESTAMPTZ(6),
    CONSTRAINT "payment_reconciliation_findings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "payment_reconciliation_findings_dedupe_uq" UNIQUE ("dedupe_key"),
    CONSTRAINT "payment_reconciliation_findings_type_ck" CHECK ("finding_type" IN (
      'UNKNOWN_APPROVAL','AMOUNT_MISMATCH','MERCHANT_ID_MISMATCH','MISSED_APPROVAL','EXCESS_PAYMENT','EXTERNAL_CANCEL','REFUND_MISMATCH','UNKNOWN_CANCEL')),
    CONSTRAINT "payment_reconciliation_findings_status_ck" CHECK ("status" IN ('OPEN','RESOLVED')),
    CONSTRAINT "payment_reconciliation_findings_resolved_ck" CHECK (("status" = 'RESOLVED') = ("resolved_at" IS NOT NULL)),
    CONSTRAINT "payment_reconciliation_findings_detail_ck" CHECK (jsonb_typeof("detail") = 'object'),
    CONSTRAINT "payment_reconciliation_findings_payment_fk" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "payment_reconciliation_findings_order_fk" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE INDEX "payment_reconciliation_findings_status_created_idx" ON "payment_reconciliation_findings" ("status", "created_at");
CREATE INDEX "payment_reconciliation_findings_payment_idx" ON "payment_reconciliation_findings" ("payment_id");
