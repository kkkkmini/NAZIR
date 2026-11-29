/**
 * SQL implementations of ReconStore / PaymentReader. The store needs the DRAFT tables of
 * docs/drafts/payment_reconciliation.migration.sql (not in the shared schema yet — adoption is coordinated with the
 * integration session); the reader uses only the existing `payments` table.
 */
import type { SqlExecutor } from "../../db/sql";
import type { PaymentProviderName } from "../providers/types";
import type { Checkpoint, Finding, KnownPayment, PaymentReader, ReconStore } from "./types";

export type Exec = <T>(sql: string, params?: unknown[]) => Promise<T[]>;

export class SqlPaymentReader implements PaymentReader {
  constructor(private readonly exec: Exec, private readonly provider: PaymentProviderName) {}
  async find(providerPaymentId: string, merchantPaymentRef: string): Promise<KnownPayment | null> {
    const rows = await this.exec<{ id: string; order_id: string; status: string; role: string | null; provider_payment_id: string | null; merchant_payment_ref: string; requested_amount: string; approved_amount: string | null; refunded_amount: string }>(
      `SELECT "id", "order_id", "status", "role", "provider_payment_id", "merchant_payment_ref", "requested_amount"::text, "approved_amount"::text, "refunded_amount"::text
         FROM "payments" WHERE "provider" = $1 AND ("provider_payment_id" = $2 OR "merchant_payment_ref" = $3)
        ORDER BY ("provider_payment_id" = $2) DESC NULLS LAST LIMIT 1`,
      [this.provider, providerPaymentId, merchantPaymentRef],
    );
    const r = rows[0];
    if (!r) return null;
    return {
      id: r.id,
      orderId: r.order_id,
      status: r.status,
      role: r.role,
      providerPaymentId: r.provider_payment_id,
      merchantPaymentRef: r.merchant_payment_ref,
      requestedAmount: BigInt(r.requested_amount),
      approvedAmount: r.approved_amount === null ? null : BigInt(r.approved_amount),
      refundedAmount: BigInt(r.refunded_amount),
    };
  }
}

export class SqlReconStore implements ReconStore {
  constructor(private readonly exec: Exec, private readonly provider: PaymentProviderName, private readonly name = "toss_transactions") {}

  async acquireLease(ttlMs: number): Promise<boolean> {
    await this.exec(`INSERT INTO "payment_reconciliation_state" ("name", "until") VALUES ($1, now() - interval '1 day') ON CONFLICT ("name") DO NOTHING`, [this.name]);
    const r = await this.exec<{ name: string }>(
      `UPDATE "payment_reconciliation_state" SET "lease_until" = clock_timestamp() + $2::int * interval '1 millisecond', "updated_at" = now()
        WHERE "name" = $1 AND ("lease_until" IS NULL OR "lease_until" < clock_timestamp()) RETURNING "name"`,
      [this.name, ttlMs],
    );
    return r.length === 1;
  }
  async releaseLease(): Promise<void> {
    await this.exec(`UPDATE "payment_reconciliation_state" SET "lease_until" = NULL, "updated_at" = now() WHERE "name" = $1`, [this.name]);
  }
  async loadCheckpoint(): Promise<Checkpoint | null> {
    const [r] = await this.exec<{ until: Date; in_progress: { from: string; to: string; after: string | null } | null }>(
      `SELECT "until", "in_progress" FROM "payment_reconciliation_state" WHERE "name" = $1`,
      [this.name],
    );
    if (!r) return null;
    const p = r.in_progress;
    return { until: new Date(r.until), inProgress: p ? { from: new Date(p.from), to: new Date(p.to), after: p.after } : null };
  }
  async saveCheckpoint(c: Checkpoint): Promise<void> {
    const p = c.inProgress ? JSON.stringify({ from: c.inProgress.from.toISOString(), to: c.inProgress.to.toISOString(), after: c.inProgress.after }) : null;
    await this.exec(`UPDATE "payment_reconciliation_state" SET "until" = $2::timestamptz, "in_progress" = $3::jsonb, "updated_at" = now() WHERE "name" = $1`, [this.name, c.until.toISOString(), p]);
  }
  async recordFinding(f: Finding): Promise<boolean> {
    const r = await this.exec<{ id: string }>(
      `INSERT INTO "payment_reconciliation_findings" ("dedupe_key", "finding_type", "provider", "transaction_key", "provider_payment_id", "merchant_payment_ref", "payment_id", "order_id", "detail")
       VALUES ($1, $2, $3, $4, $5, $6, $7::uuid, $8::uuid, $9::jsonb) ON CONFLICT ("dedupe_key") DO NOTHING RETURNING "id"`,
      [f.dedupeKey, f.type, this.provider, f.transactionKey, f.providerPaymentId, f.merchantPaymentRef, f.paymentId, f.orderId, JSON.stringify(f.detail)],
    );
    return r.length === 1;
  }
}

/** Adapts a booking-transaction SqlExecutor-style function to Exec. */
export const execOf = (tx: SqlExecutor): Exec => (sql, params = []) => tx(sql, params);
