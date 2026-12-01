/** RCC-01~03 (Step 6 unit 6): recovery settings — Q-003 defaults, validation, schedule repeat (no give-up). */
import { describe, expect, it } from "vitest";
import { DEFAULT_RECOVERY_CONFIG, loadRecoveryConfig, RecoveryConfigError, requeryDelaySec, requeryElapsedSec } from "@/server/payments/recovery-config";

describe("recovery config", () => {
  it("RCC-01 defaults are Q-003's recommendation (0, +1, +2, +5, +10, +20, +30 min), lease 120 s, batch 5, prolonged 30 min", () => {
    expect(loadRecoveryConfig({})).toEqual({ scheduleSec: [0, 60, 60, 180, 300, 600, 600, 1800], leaseSec: 120, batchSize: 5, prolongedAfterSec: 1800 });
    expect(DEFAULT_RECOVERY_CONFIG.batchSize).toBe(5);
  });
  it("RCC-02 explicit values; invalid ones refused (fail closed)", () => {
    expect(loadRecoveryConfig({ NAZIR_PAYMENT_REQUERY_SCHEDULE_SEC: " 0, 30 ,90", NAZIR_PAYMENT_REQUERY_LEASE_SEC: "60", NAZIR_PAYMENT_REQUERY_BATCH: "10", NAZIR_PAYMENT_UNKNOWN_ALERT_SEC: "600" })).toEqual({
      scheduleSec: [0, 30, 90],
      leaseSec: 60,
      batchSize: 10,
      prolongedAfterSec: 600,
    });
    for (const env of [
      { NAZIR_PAYMENT_REQUERY_SCHEDULE_SEC: "0,,5" },
      { NAZIR_PAYMENT_REQUERY_SCHEDULE_SEC: "-1" },
      { NAZIR_PAYMENT_REQUERY_SCHEDULE_SEC: "86401" },
      { NAZIR_PAYMENT_REQUERY_LEASE_SEC: "10" },
      { NAZIR_PAYMENT_REQUERY_BATCH: "0" },
      { NAZIR_PAYMENT_REQUERY_BATCH: "101" },
      { NAZIR_PAYMENT_UNKNOWN_ALERT_SEC: "1h" },
    ])
      expect(() => loadRecoveryConfig(env)).toThrow(RecoveryConfigError);
  });
  it("RCC-03 the last interval repeats forever (there is no retry limit that ends recovery)", () => {
    const cfg = { ...DEFAULT_RECOVERY_CONFIG, scheduleSec: [0, 60, 1800] };
    expect([0, 1, 2, 3, 50, 10_000].map((n) => requeryDelaySec(cfg, n))).toEqual([0, 60, 1800, 1800, 1800, 1800]);
  });
});

it("Q-003 default cumulative offsets and 30 minute steady-state retries",()=>{let elapsed=0;expect(Array.from({length:10},(_,n)=>elapsed+=requeryDelaySec(DEFAULT_RECOVERY_CONFIG,n))).toEqual([0,60,120,300,600,1200,1800,3600,5400,7200]);});

it("Q-003 absolute offsets stay anchored to UNKNOWN onset",()=>{expect(Array.from({length:10},(_,i)=>requeryElapsedSec(DEFAULT_RECOVERY_CONFIG,i))).toEqual([0,60,120,300,600,1200,1800,3600,5400,7200]);});
