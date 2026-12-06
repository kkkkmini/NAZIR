/**
 * A-1 local/test-only payment harness: finishes the payment of one REAL local order through the REAL server payment
 * flow (startPayment → Tx1 → Mock PG confirm → Tx2/Tx3) so the customer screens can be checked in each server state.
 *
 * Why a script: the Mock provider has no payment window and no browser route by design (mock.ts: "nothing reachable by
 * a user changes its behaviour"), and the return route only accepts TOSS. Toss Sandbox needs test keys this environment
 * does not have. This script is the stand-in for "the buyer finished the window" — it never runs in the app process,
 * adds no route and changes no server code. The order state it produces is exactly what the server would produce.
 *
 * Guarded like `prisma db seed` (NAZIR_RUNTIME_ENV=local|test, local database only); the Mock provider itself refuses
 * any other runtime. Never point it at a shared/preview/production database.
 *
 *   set -a; . ./.env.local; set +a; npx tsx scripts/a1-local-mock-pay.ts <orderId> [approve|decline|unknown]
 *
 * approve → PAID; decline → PENDING again (proven failure, buyer may retry within the hold); unknown → the PG response
 * is lost (INDETERMINATE) → protected PAYMENT_CONFIRMING. With `--recover-on-stdin` the process then keeps its in-memory
 * PG ledger, waits for a line "recover" on stdin and runs the server's targeted payment recovery (PG lookup by payment
 * key, no confirm resend) after compressing the protection window (Tx3 → PAYMENT_UNKNOWN) — the order becomes PAID,
 * as the scheduled jobs would do with a real PG.
 * Without it, an "unknown" order stays protected (the Mock ledger dies with this process).
 */
import { randomBytes, randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { idempotencyKeyHash } from "../src/server/booking/idempotency";
import { loadDbPoolConfig } from "../src/server/config/db-pool-config";
import { assertDevSeedAllowed } from "../src/server/db/seed-guard";
import { buildPgPoolConfig } from "../src/server/db/pg-adapter";
import { processSuccessReturn } from "../src/server/payments/confirm-flow";
import { MOCK_MERCHANT_ID, MockPaymentProvider } from "../src/server/payments/providers/mock";
import { startPayment } from "../src/server/payments/start-payment";
import { runTargetedPaymentRecovery } from "../src/server/payments/recovery";
import { markConfirmUnknown } from "../src/server/payments/tx3";
import { loadRecoveryConfig } from "../src/server/payments/recovery-config";
import { createInterface } from "node:readline";

type Mode = "approve" | "decline" | "unknown";

async function main() {
  const [orderId, modeArg = "approve"] = process.argv.slice(2);
  const mode = modeArg as Mode;
  if (!orderId || !/^[0-9a-f-]{36}$/i.test(orderId) || !["approve", "decline", "unknown"].includes(mode)) {
    throw new Error("usage: a1-local-mock-pay.ts <orderId> [approve|decline|unknown]");
  }
  const { runtimeEnv, url, variable } = assertDevSeedAllowed(process.env);
  const prisma = new PrismaClient({ adapter: new PrismaPg(buildPgPoolConfig(url, variable)) });
  try {
    const rows = await prisma.$queryRawUnsafe<{ status: string; total: string; token_hash: string; binding: string }[]>(
      `SELECT o.status, o.total_amount::text AS total, s.token_hash, s.browser_binding_hash AS binding
         FROM orders o JOIN identity_sessions s ON s.id = o.identity_session_id WHERE o.id = $1::uuid`,
      orderId,
    );
    const o = rows[0];
    if (!o) throw new Error("order not found");
    if (o.status !== "PENDING") throw new Error(`order is ${o.status}, not PENDING`);

    const tx = { startTx: ((fn, options) => prisma.$transaction((t) => fn(t), options)) as Parameters<typeof startPayment>[0]["tx"]["startTx"], limits: loadDbPoolConfig(process.env, runtimeEnv) };
    const st = await startPayment(
      {
        tx,
        provider: "mock",
        clientKey: null,
        variantKey: null,
        rateLimit: { keys: { name: "A1_LOCAL_HARNESS", currentVersion: "v1", keys: new Map([["v1", randomBytes(32)]]) }, policies: new Map() },
        methods: { enabled: ["CARD"], cardCompanies: ["SHINHAN"] },
        appOrigin: process.env.NAZIR_APP_ORIGIN ?? "http://localhost:3100",
      },
      { orderId, sessionTokenHash: o.token_hash, bindingHash: o.binding, idempotencyKeyHash: idempotencyKeyHash(randomUUID()), method: { methodType: "CARD" } },
    );
    const mock = new MockPaymentProvider(runtimeEnv, { now: async () => new Date() });
    // The Mock ledger is per process and numbers its PG transactions from 1; continue after the ids already stored so
    // a second harness run never collides with payments_provider_pg_txn_uq (local DB only).
    const [seq] = await prisma.$queryRawUnsafe<{ n: number }[]>(
      `SELECT COALESCE(MAX(substring(pg_transaction_id from 'mock_tx_([0-9]+)')::int), 0) AS n FROM payments WHERE provider = 'MOCK'`,
    );
    mock.control.txSeq = Number(seq?.n ?? 0);
    const key = `pk_${randomUUID().replace(/-/g, "")}`;
    const amount = BigInt(o.total);
    await mock.control.authorize({ providerPaymentId: key, merchantPaymentRef: st.body.checkout.orderId, amount, method: { methodType: "CARD", methodRaw: "카드", cardCompany: "SHINHAN" } });
    if (mode === "decline") mock.control.queueConfirmFor(key, { kind: "decline", code: "REJECT_CARD_COMPANY" });
    if (mode === "unknown") mock.control.queueConfirmFor(key, { kind: "lost_response" });
    const r = await processSuccessReturn(
      { tx, provider: mock, policy: { allowList: { card: true, cardCompanies: ["SHINHAN"], easyPayProviders: [] }, expectedMerchantIds: [MOCK_MERCHANT_ID] } },
      { provider: "MOCK", merchantPaymentRef: st.body.checkout.orderId, providerPaymentId: key, amount },
    );
    const status = async () => (await prisma.$queryRawUnsafe<{ status: string }[]>(`SELECT status FROM orders WHERE id = $1::uuid`, orderId))[0]?.status;
    const out = (o: object) => console.log(JSON.stringify(o, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
    out({ orderId, mode, paymentId: st.body.paymentId, flow: r, orderStatus: await status() });
    if (mode === "unknown" && process.argv.includes("--recover-on-stdin")) {
      const rl = createInterface({ input: process.stdin });
      for await (const line of rl) if (line.trim() === "recover") break;
      rl.close();
      // Compress time for this one order (local DB only): the confirm protection window elapses → Tx3 marks it
      // PAYMENT_UNKNOWN, the payment is due → the real targeted recovery (PG lookup, no confirm resend).
      await prisma.$executeRawUnsafe(`UPDATE orders SET confirm_protected_until = now() - interval '1 second' WHERE id = $1::uuid AND status = 'PAYMENT_CONFIRMING'`, orderId);
      const t3 = await markConfirmUnknown(tx, orderId);
      out({ orderId, tx3: t3.kind, orderStatus: await status() });
      await prisma.$executeRawUnsafe(`UPDATE payments SET next_requery_at = now() - interval '1 second' WHERE id = $1::uuid`, st.body.paymentId);
      const rec = await runTargetedPaymentRecovery(
        { tx, provider: mock, policy: { allowList: { card: true, cardCompanies: ["SHINHAN"], easyPayProviders: [] }, expectedMerchantIds: [MOCK_MERCHANT_ID] }, config: loadRecoveryConfig(process.env) },
        st.body.paymentId,
      );
      out({ orderId, recovery: rec.kind, results: rec.results, orderStatus: await status() });
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
