import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import type { SqlExecutor } from "../../../src/server/db/sql";
import { SqlOutboxRepository } from "../../../src/server/outbox/repository";
import { cloneTestDb, destroyTestDb, resolveTestServer, type TestDb } from "./helpers/pg";

let db: TestDb;
let repo: SqlOutboxRepository;
const sql: SqlExecutor = async <T>(query: string, params: unknown[]) => (await db.query(query, params)).rows as T[];
const policy = {leaseMs: 60000, maxAttempts: 3};
beforeAll(async () => {
  db = await cloneTestDb(resolveTestServer(), inject("templateDb"));
  repo = new SqlOutboxRepository(sql);
});
afterAll(async () => { await destroyTestDb(db); });
beforeEach(async () => { await db.query("DELETE FROM outbox_events"); });
async function event(aggregate: string, version: number, status = "PENDING") {
  const {rows} = await db.query<{id:string}>(
    "INSERT INTO outbox_events(event_type,aggregate_type,aggregate_id,aggregate_version,payload,status) VALUES ('ORDER_CREATED','ORDER',$1,$2,'{}'::jsonb,$3) RETURNING id",
    [aggregate, version, status],
  );
  return rows[0].id;
}
describe("OUT-04/05/08: PostgreSQL claims", () => {
  it("claims only the selected pilot order and leaves other events available", async () => {
    const unrelated = await event(randomUUID(), 1);
    const order = randomUUID();
    const selected = await event(order, 1);
    const pilot = new SqlOutboxRepository(sql, order);
    expect((await pilot.claim(policy))?.id).toBe(selected);
    expect(await pilot.claim(policy)).toBeNull();
    expect((await repo.claim(policy))?.id).toBe(unrelated);
  });
  it("claims once across concurrent workers and does not skip an older event", async () => {
    const aggregate = randomUUID();
    const first = await event(aggregate, 1);
    const second = await event(aggregate, 2);
    const runs = await Promise.all(Array.from({length:4}, () => repo.claim(policy)));
    const claims = runs.filter(r => r !== null);
    expect(claims).toHaveLength(1);
    expect(claims[0].id).toBe(first);
    expect(await repo.complete(claims[0], "SENT")).toBe(true);
    expect((await repo.claim(policy))?.id).toBe(second);
  });
  it("does not block other aggregates on a live lease or DEAD predecessor", async () => {
    const blocked = randomUUID();
    await event(blocked, 1, "DEAD");
    await event(blocked, 2);
    const other = await event(randomUUID(), 1);
    expect((await repo.claim(policy))?.id).toBe(other);
    expect(await repo.claim(policy)).toBeNull();
  });
  it("reclaims an expired lease and rejects an old acknowledgement", async () => {
    const id = await event(randomUUID(), 1);
    const a = (await repo.claim(policy))!;
    await db.query("UPDATE outbox_events SET locked_until = now() - interval '1 second' WHERE id = $1", [id]);
    const b = (await repo.claim(policy))!;
    expect(b.id).toBe(id);
    expect(b.attemptCount).toBe(2);
    expect(b.leaseToken).not.toBe(a.leaseToken);
    expect(await repo.complete(a, "SENT")).toBe(false);
    expect(await repo.complete(b, "SENT")).toBe(true);
    expect(await repo.complete(b, "SENT")).toBe(false);
  });
  it("finds a newer SENT version without sending an older payload", async () => {
    const aggregate = randomUUID();
    const old = await event(aggregate, 1);
    await event(aggregate, 2, "SENT");
    const c = (await repo.claim(policy))!;
    expect(c).toMatchObject({id:old, newerSent:true, attemptCount:0});
    expect(await repo.complete(c, "SUPERSEDED")).toBe(true);
    expect(await repo.claim(policy)).toBeNull();
  });
  it("does not acknowledge even an unreclaimed expired lease", async () => {
    const id = await event(randomUUID(), 1);
    const c = (await repo.claim(policy))!;
    await db.query("UPDATE outbox_events SET locked_until = now() - interval '1 second' WHERE id = $1", [id]);
    expect(await repo.complete(c, "SENT")).toBe(false);
  });
});
