import { afterEach, expect, it, vi } from "vitest";
import type { SqlExecutor } from "../../src/server/db/sql";
import { runAlertDelivery } from "../../src/server/jobs/alert-delivery";

afterEach(() => vi.useRealTimers());

it.each([[1, "RETRY"], [2, "DEAD"]] as const)(
  "bounds a stalled delivery on attempt %i and records %s",
  async (attempt, outcome) => {
    vi.useFakeTimers();
    const createdAt = new Date("2026-12-02T00:00:00Z");
    const sql = vi.fn()
      .mockResolvedValueOnce([{ alert_id: "alert" }])
      .mockResolvedValueOnce([{
        id: "alert", code: "PG_RECONCILIATION_MISMATCH", severity: "CRITICAL",
        created_at: createdAt, attempt, exhausted: false,
      }])
      .mockResolvedValueOnce([{ alert_id: "alert" }]);
    let signal: AbortSignal | undefined;
    const send = vi.fn((_message, _key, receivedSignal: AbortSignal) => {
      signal = receivedSignal;
      return new Promise<{ acknowledgedId: string }>(() => {});
    });

    const run = runAlertDelivery(sql as SqlExecutor, { send }, {
      maxAttempts: 2, leaseMs: 1000, retryMs: 1000, batchSize: 1,
      activeSince: createdAt.toISOString(),
    });
    await vi.advanceTimersByTimeAsync(499);
    expect(signal?.aborted).toBe(false);
    expect(sql).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);

    expect(signal?.aborted).toBe(true);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ id: "alert" }), "nazir-alert:alert", signal);
    expect(sql.mock.calls[2][1][2]).toBe(outcome);
    await expect(run).resolves.toEqual({
      enqueued: 1, claimed: 1, sent: 0, lostLease: 0,
      retry: outcome === "RETRY" ? 1 : 0, dead: outcome === "DEAD" ? 1 : 0,
    });
  },
);
