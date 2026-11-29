/**
 * Minimal valid-row builders (plain SQL, no Prisma Client) so tests exercise the database exactly
 * as a raw-SQL service would. Every builder returns the inserted row; `overrides` use snake_case
 * column names and replace the defaults.
 */
import { randomInt, randomUUID } from "node:crypto";
import { expect } from "vitest";
import type { Queryable } from "../contract";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const IDENT = /^[a-z_][a-z0-9_]*$/;

export async function insert(q: Queryable, table: string, row: Row): Promise<Row> {
  const cols = Object.keys(row);
  for (const c of [table, ...cols]) if (!IDENT.test(c)) throw new Error(`bad identifier ${c}`);
  const sql = cols.length
    ? `INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING *`
    : `INSERT INTO "${table}" DEFAULT VALUES RETURNING *`;
  const { rows } = await q.query(sql, cols.map((c) => row[c]));
  return rows[0] as Row;
}

export async function update(q: Queryable, table: string, id: string, set: Row): Promise<void> {
  const cols = Object.keys(set);
  for (const c of [table, ...cols]) if (!IDENT.test(c)) throw new Error(`bad identifier ${c}`);
  await q.query(
    `UPDATE "${table}" SET ${cols.map((c, i) => `"${c}" = $${i + 1}`).join(", ")} WHERE "id" = $${cols.length + 1}`,
    [...cols.map((c) => set[c]), id],
  );
}

const rnd = () => randomUUID().replace(/-/g, "").slice(0, 12);

/**
 * A unique order number for fixtures that matches the DB format CHECK (Q-025, `^NZ-[0-9]{6}-[0-9]{6,}$`) without using
 * the real sequence. The month `999912` is deliberately impossible, so a fixture number can never be mistaken for one
 * issued by `next_order_number()`.
 */
export const testOrderNumber = () => `NZ-999912-${String(randomInt(0, 2 ** 47)).padStart(15, "0")}`;
const inMinutes = (m: number) => new Date(Date.now() + m * 60_000);

export const mkVenue = (q: Queryable, o: Row = {}) => insert(q, "venues", { name: `venue-${rnd()}`, ...o });

export const mkShow = (q: Queryable, venueId: string, o: Row = {}) =>
  insert(q, "shows", { venue_id: venueId, title: "t", slug: `show-${rnd()}`, status: "PUBLISHED", ...o });

export const mkSession = (q: Queryable, showId: string, venueId: string, o: Row = {}) =>
  insert(q, "show_sessions", {
    show_id: showId,
    venue_id: venueId,
    starts_at: inMinutes(60 * 24 * 30),
    sales_status: "ON_SALE",
    ...o,
  });

export const mkSeat = (q: Queryable, venueId: string, o: Row = {}) => {
  const n = rnd();
  return insert(q, "seats", { venue_id: venueId, svg_seat_id: `svg-${n}`, section_name: "A", row_label: "1", seat_number: n, ...o });
};

export const mkSessionSeat = (q: Queryable, sessionId: string, seatId: string, venueId: string, o: Row = {}) =>
  insert(q, "session_seats", { show_session_id: sessionId, seat_id: seatId, venue_id: venueId, price: 100000, status: "AVAILABLE", ...o });

export const mkSubject = (q: Queryable, o: Row = {}) =>
  insert(q, "identity_subjects", { subject_key_hash: `hash-${rnd()}`, subject_key_type: "DI", key_version: 1, ...o });

/** Creates a VERIFIED verification and the identity session claiming it. Returns the session row. */
export async function mkIdentitySession(q: Queryable, subjectId: string, o: Row = {}) {
  // A claim (CONSUMED verification + its session) written by ONE statement: the deferred claim triggers (A-040) check the
  // final state at commit, so this also works on a pool in autocommit mode.
  const bind = `bind-${rnd()}`;
  const { rows } = await q.query(
    `WITH v AS (
       INSERT INTO identity_verifications (purpose, provider, provider_transaction_id, browser_binding_hash, state_nonce_hash, status, identity_subject_id, expires_at)
       VALUES ('BOOKING', 'MOCK', $1, $2, $3, 'CONSUMED', $4, $5) RETURNING id, browser_binding_hash)
     INSERT INTO identity_sessions (identity_verification_id, identity_subject_id, purpose, token_hash, browser_binding_hash, status, expires_at)
     SELECT v.id, $4, 'BOOKING', $6, v.browser_binding_hash, 'ACTIVE', $7 FROM v RETURNING *`,
    [`txn-${rnd()}`, bind, `nonce-${rnd()}`, subjectId, inMinutes(10), `tok-${rnd()}`, inMinutes(30)],
  );
  const session = rows[0] as Row;
  if (Object.keys(o).length === 0) return session;
  await update(q, "identity_sessions", session.id, o);
  return { ...session, ...o };
}

/**
 * DATABASE.md §11.2 step 1: the purchase_quotas row is ensured (INSERT ... ON CONFLICT DO NOTHING) before an order
 * exists. Since S4 the DB requires it (orders_quota_fk), so every order fixture does the same.
 */
export async function ensureQuota(q: Queryable, subjectId: string, sessionId: string, seatLimit = 4): Promise<void> {
  await q.query(
    `INSERT INTO purchase_quotas (identity_subject_id, show_session_id, seat_limit)
     VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
    [subjectId, sessionId, seatLimit],
  );
}

export async function mkOrder(
  q: Queryable,
  ref: { sessionId: string; subjectId: string; identitySessionId: string },
  o: Row = {},
) {
  await ensureQuota(q, ref.subjectId, ref.sessionId);
  return insert(q, "orders", {
    order_number: testOrderNumber(),
    show_session_id: ref.sessionId,
    identity_subject_id: ref.subjectId,
    identity_session_id: ref.identitySessionId,
    status: "PENDING",
    customer_name: "n",
    customer_phone: "p",
    total_amount: 100000,
    hold_expires_at: inMinutes(7),
    ...o,
  });
}

export const mkOrderItem = (q: Queryable, ref: { orderId: string; sessionId: string; sessionSeatId: string }, o: Row = {}) =>
  insert(q, "order_items", { order_id: ref.orderId, show_session_id: ref.sessionId, session_seat_id: ref.sessionSeatId, price: 100000, ...o });

export const mkHold = (q: Queryable, ref: { orderId: string; orderItemId: string; sessionSeatId: string }, o: Row = {}) =>
  insert(q, "seat_holds", { order_id: ref.orderId, order_item_id: ref.orderItemId, session_seat_id: ref.sessionSeatId, status: "ACTIVE", ...o });

/** Default start-time allow-list of fixture payments (matches the POLICY of the Step 6 sale tests). */
export const TEST_POLICY_SNAPSHOT = { v: 1, card: true, cardCompanies: ["SHINHAN"], easyPayProviders: ["TOSSPAY"] };

export const mkPayment = (q: Queryable, orderId: string, o: Row = {}) => {
  const row: Row = {
    order_id: orderId,
    provider: "MOCK",
    merchant_payment_ref: `pay-${rnd()}${rnd()}`,
    status: "READY",
    method_type: "CARD",
    requested_amount: 100000,
    return_nonce_hash: `rn-${rnd()}`,
    checkout_expires_at: inMinutes(7),
    ...o,
  };
  // A-039: the requested method is always recorded; unless a test says otherwise it is the method used.
  if (!("requested_method_type" in o)) row.requested_method_type = row.method_type === "EASY_PAY" ? "EASY_PAY" : "CARD";
  // A-030 / A-058: attempts carry their start-time allow-list (pass method_policy_snapshot: null for a legacy row).
  if (!("method_policy_snapshot" in o)) row.method_policy_snapshot = JSON.stringify(TEST_POLICY_SNAPSHOT);
  // A-039: OTHER keeps the PG label.
  if (row.method_type === "OTHER" && !("provider_method_raw" in o)) row.provider_method_raw = "가상계좌";
  // A-038: a SUCCEEDED payment carries its approval time.
  if (row.status === "SUCCEEDED" && !("approved_at" in o)) row.approved_at = new Date();
  return insert(q, "payments", row);
};

/**
 * A confirmed order as Tx2 produces it (DATABASE.md §11.7): a SUCCEEDED PRIMARY payment for the order's total and the
 * order set to PAID pointing at it. The two writes may happen in either order inside one transaction; the deferred
 * consistency triggers check the final state at commit.
 */
export async function confirmOrder(q: Queryable, order: Row, o: Row = {}): Promise<Row> {
  const payment = await mkPayment(q, order.id, {
    status: "SUCCEEDED",
    role: "PRIMARY",
    requested_amount: order.total_amount,
    approved_amount: order.total_amount,
    ...o,
  });
  await update(q, "orders", order.id, { status: "PAID", confirmed_payment_id: payment.id, paid_at: new Date() });
  return payment;
}

/** Runs the deferred (commit-time) checks now, then restores deferral. Throws exactly like COMMIT would. */
export async function checkAtCommit(q: Queryable): Promise<void> {
  await q.query("SET CONSTRAINTS ALL IMMEDIATE");
  await q.query("SET CONSTRAINTS ALL DEFERRED");
}

export const mkRefund = (q: Queryable, ref: { orderId: string; paymentId: string }, o: Row = {}) =>
  insert(q, "refunds", {
    order_id: ref.orderId,
    payment_id: ref.paymentId,
    refund_type: "SEAT",
    provider: "MOCK",
    total_amount: 100000,
    status: "REQUESTED",
    ...o,
  });

export const mkTicket = (q: Queryable, ref: { orderItemId: string; sessionSeatId: string }, o: Row = {}) =>
  insert(q, "tickets", {
    ticket_number: `T-${rnd()}`,
    order_item_id: ref.orderItemId,
    session_seat_id: ref.sessionSeatId,
    status: "ISSUED",
    issued_at: new Date(),
    ...o,
  });

export const mkAdmin = (q: Queryable, o: Row = {}) =>
  insert(q, "admins", { email: `a-${rnd()}@example.test`, password_hash: "x", name: "a", role: "STAFF", ...o });

export const mkQuota = (q: Queryable, subjectId: string, sessionId: string, o: Row = {}) =>
  insert(q, "purchase_quotas", { identity_subject_id: subjectId, show_session_id: sessionId, seat_limit: 4, ...o });

/**
 * A ready-to-use world: venue V1 / show / sessions S1, S2 (both V1) / seats a,b,c in V1 with session
 * seats in S1 (and `a` in S2) / a second venue V2 with one seat / two identity subjects with sessions.
 */
export async function mkWorld(q: Queryable) {
  const v1 = await mkVenue(q);
  const v2 = await mkVenue(q);
  const show = await mkShow(q, v1.id);
  const s1 = await mkSession(q, show.id, v1.id);
  const s2 = await mkSession(q, show.id, v1.id);
  const seatA = await mkSeat(q, v1.id);
  const seatB = await mkSeat(q, v1.id);
  const seatC = await mkSeat(q, v1.id);
  const seatV2 = await mkSeat(q, v2.id);
  const s1a = await mkSessionSeat(q, s1.id, seatA.id, v1.id);
  const s1b = await mkSessionSeat(q, s1.id, seatB.id, v1.id);
  const s1c = await mkSessionSeat(q, s1.id, seatC.id, v1.id);
  const s2a = await mkSessionSeat(q, s2.id, seatA.id, v1.id);
  const u1 = await mkSubject(q);
  const u2 = await mkSubject(q);
  const is1 = await mkIdentitySession(q, u1.id);
  const is2 = await mkIdentitySession(q, u2.id);
  const ref = (subject: Row, identitySession: Row, session: Row = s1) => ({
    sessionId: session.id as string,
    subjectId: subject.id as string,
    identitySessionId: identitySession.id as string,
  });
  return { v1, v2, show, s1, s2, seatA, seatB, seatC, seatV2, s1a, s1b, s1c, s2a, u1, u2, is1, is2, ref };
}

/**
 * Runs `sql` inside a SAVEPOINT, asserts PostgreSQL rejects it with the expected SQLSTATE (and
 * constraint name when given), then rolls back to the savepoint so the transaction stays usable.
 */
export async function expectDbError(
  q: Queryable,
  sql: string,
  values: unknown[],
  expected: { code: string; constraint?: string; message?: RegExp },
): Promise<void> {
  await q.query("SAVEPOINT expect_err");
  let err: (Error & { code?: string; constraint?: string }) | undefined;
  try {
    await q.query(sql, values);
  } catch (e) {
    err = e as Error & { code?: string; constraint?: string };
  }
  await q.query("ROLLBACK TO SAVEPOINT expect_err");
  await q.query("RELEASE SAVEPOINT expect_err");
  expect(err, `expected the database to reject: ${sql}`).toBeDefined();
  expect(err!.code, `SQLSTATE (${err!.message})`).toBe(expected.code);
  if (expected.constraint) expect(err!.constraint, "constraint name").toBe(expected.constraint);
  if (expected.message) expect(err!.message).toMatch(expected.message);
}

/** Convenience wrapper for the builders above, which throw the raw pg error on violation. */
export async function expectInsertError(
  q: Queryable,
  build: () => Promise<unknown>,
  expected: { code: string; constraint?: string },
): Promise<void> {
  await q.query("SAVEPOINT expect_err");
  let err: (Error & { code?: string; constraint?: string }) | undefined;
  try {
    await build();
  } catch (e) {
    err = e as Error & { code?: string; constraint?: string };
  }
  await q.query("ROLLBACK TO SAVEPOINT expect_err");
  await q.query("RELEASE SAVEPOINT expect_err");
  expect(err, "expected the database to reject the statement").toBeDefined();
  expect(err!.code, `SQLSTATE (${err!.message})`).toBe(expected.code);
  if (expected.constraint) expect(err!.constraint, "constraint name").toBe(expected.constraint);
}

/**
 * Asserts that `mutate` itself is ACCEPTED statement by statement but the transaction cannot COMMIT: the deferred
 * constraint triggers (S3) reject the final state. `SET CONSTRAINTS ALL IMMEDIATE` runs the pending checks exactly as
 * COMMIT would. The phase assertion guarantees the rejection came from a deferred check, not from an immediate one.
 */
export async function expectCommitError(
  q: Queryable,
  mutate: () => Promise<unknown>,
  expected: { code: string; constraint: string },
): Promise<void> {
  await q.query("SAVEPOINT expect_commit_err");
  let err: (Error & { code?: string; constraint?: string }) | undefined;
  let phase: "statement" | "commit" | "none" = "none";
  try {
    phase = "statement";
    await mutate();
    phase = "commit";
    await q.query("SET CONSTRAINTS ALL IMMEDIATE");
    phase = "none";
  } catch (e) {
    err = e as Error & { code?: string; constraint?: string };
  }
  await q.query("ROLLBACK TO SAVEPOINT expect_commit_err");
  await q.query("RELEASE SAVEPOINT expect_commit_err");
  await q.query("SET CONSTRAINTS ALL DEFERRED");
  expect(err, "expected the final state to be rejected at commit").toBeDefined();
  expect(phase, `statements must be accepted and the COMMIT-time check must reject (got: ${err?.message})`).toBe("commit");
  expect(err!.code, `SQLSTATE (${err!.message})`).toBe(expected.code);
  expect(err!.constraint, "constraint name").toBe(expected.constraint);
}

export const PG = {
  uniqueViolation: "23505",
  checkViolation: "23514",
  foreignKeyViolation: "23503",
  restrictViolation: "23001",
} as const;
