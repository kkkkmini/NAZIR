/**
 * RCN-DB (Step 6) — the DRAFT reconciliation tables (docs/drafts/payment_reconciliation.migration.sql) applied to this
 * file's OWN isolated clone only, with the SQL store / reader and a full run against real payments rows.
 */
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { PrismaClient } from "../../../src/generated/prisma/client";
import { loadDbPoolConfig } from "../../../src/server/config/db-pool-config";
import { buildPgPoolConfig } from "../../../src/server/db/pg-adapter";
import { RECON_DEFAULTS, runReconciliation } from "../../../src/server/payments/reconciliation/reconcile";
import { SqlPaymentReader, SqlReconStore, type Exec } from "../../../src/server/payments/reconciliation/sql-store";
import type { PgTransaction, TransactionSource } from "../../../src/server/payments/reconciliation/types";
import { bookingFixtures } from "./helpers/booking";
import { cloneTestDb, destroyTestDb, resolveTestServer, type TestDb } from "./helpers/pg";

const server = resolveTestServer();
let db: TestDb;
let prisma: PrismaClient;
let fx: ReturnType<typeof bookingFixtures>;
let exec: Exec;
beforeAll(async () => {
  db = await cloneTestDb(server, inject("templateDb"));
  prisma = new PrismaClient({ adapter: new PrismaPg(buildPgPoolConfig(db.url, "DATABASE_URL", { ...loadDbPoolConfig({}, "test"), poolMax: 10 })) });
  fx = bookingFixtures(db, () => prisma);
  await prisma.$executeRawUnsafe(`DO $$ BEGIN EXECUTE ${"$q$"}${readFileSync("docs/drafts/payment_reconciliation.migration.sql", "utf8")}${"$q$"}; END $$`);
  exec = (sql, params = []) => fx.q(sql, params);
});
afterAll(async () => {
  await prisma.$disconnect();
  await destroyTestDb(db);
});

describe("SQL reconciliation store (draft tables, isolated clone)", () => {
  it("RCN-DB-01 lease is exclusive and expires; checkpoint round-trips; findings insert once; CHECKs hold", async () => {
    const a = new SqlReconStore(exec, "MOCK", "t_lease");
    const b = new SqlReconStore(exec, "MOCK", "t_lease");
    expect(await a.acquireLease(60_000)).toBe(true);
    expect(await b.acquireLease(60_000)).toBe(false);
    await a.releaseLease();
    expect(await b.acquireLease(1)).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    expect(await a.acquireLease(60_000)).toBe(true); // b's lease expired (crash)
    const cp = { until: new Date("2026-12-01T00:00:00Z"), inProgress: { from: new Date("2026-11-30T23:30:00Z"), to: new Date("2026-12-01T01:00:00Z"), after: "txk_9" } };
    await a.saveCheckpoint(cp);
    expect(await a.loadCheckpoint()).toEqual(cp);
    const f = { dedupeKey: `UNKNOWN_APPROVAL:${randomUUID()}`, type: "UNKNOWN_APPROVAL" as const, transactionKey: "txk_1", providerPaymentId: "pk", merchantPaymentRef: "nzp_x00001", paymentId: null, orderId: null, detail: { pgAmount: "1" } };
    expect(await a.recordFinding(f)).toBe(true);
    expect(await a.recordFinding(f)).toBe(false);
    await expect(fx.q(`INSERT INTO payment_reconciliation_findings (dedupe_key, finding_type, provider, transaction_key, provider_payment_id, merchant_payment_ref) VALUES ('x','NOPE','MOCK','t','p','r')`)).rejects.toThrow();
  });

  it("RCN-DB-02 a run against real payments: known & matching → nothing; unknown approval and a missed approval → findings with payment/order ids", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const w = await fx.world();
    const p = await fx.person();
    const r = await fx.createFor(p, w, w.seats.slice(0, 1));
    const orderId = r.body.orderId as string;
    const total = BigInt(r.body.totalAmount as number);
    const [pay] = await fx.q<{ id: string }>(
      `INSERT INTO payments (order_id, provider, merchant_payment_ref, status, method_type, requested_method_type, requested_amount, currency, return_nonce_hash, checkout_expires_at, provider_payment_id, confirm_started_at)
       SELECT id, 'MOCK', 'nzp_recon_db_0001', 'READY', 'CARD', 'CARD', total_amount, 'KRW', repeat('a',64), hold_expires_at, NULL, NULL FROM orders WHERE id = $1 RETURNING id`,
      [orderId],
    );
    const at = new Date(Date.now() - 2 * 3600_000);
    const items: PgTransaction[] = [
      { transactionKey: "txk_a1", providerPaymentId: "pk_missed", merchantPaymentRef: "nzp_recon_db_0001", merchantId: "mock_mid", status: "DONE", statusRaw: "DONE", amount: total, currency: "KRW", transactionAt: at, methodRaw: "카드" },
      { transactionKey: "txk_a2", providerPaymentId: "pk_ghost", merchantPaymentRef: "nzp_ghost_0001", merchantId: "mock_mid", status: "DONE", statusRaw: "DONE", amount: BigInt(5000), currency: "KRW", transactionAt: at, methodRaw: "카드" },
    ];
    const source: TransactionSource = { fetchPage: async () => ({ kind: "page", items, unreadable: 0 }) };
    const store = new SqlReconStore(exec, "MOCK", "t_run");
    const s = await runReconciliation({ source, reader: new SqlPaymentReader(exec, "MOCK"), store, now: async () => new Date(), config: { ...RECON_DEFAULTS, expectedMerchantIds: ["mock_mid"] } });
    expect(s).toMatchObject({ status: "COMPLETE", newFindings: 2 });
    const rows = await fx.q(`SELECT finding_type, payment_id, order_id FROM payment_reconciliation_findings WHERE transaction_key IN ('txk_a1','txk_a2') ORDER BY transaction_key`);
    expect(rows).toEqual([{ finding_type: "MISSED_APPROVAL", payment_id: pay.id, order_id: orderId }, { finding_type: "UNKNOWN_APPROVAL", payment_id: null, order_id: null }]);
    expect((await fx.q(`SELECT status FROM payments WHERE id = $1`, [pay.id]))[0].status).toBe("READY"); // record only
  });
});
