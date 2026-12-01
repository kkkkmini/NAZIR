/**
 * Recovery worker settings (Step 6 unit 6). Q-003 approved elapsed offsets are converted to inter-attempt delays:
 * the defaults are Q-003's recommendation and every value can be set per environment. There is no "give up" setting —
 * reaching the end of the schedule only repeats its last interval; it never fails a payment or releases a seat (D-003).
 *
 *   NAZIR_PAYMENT_REQUERY_SCHEDULE_SEC  delay before re-query n (n = requery_count), comma list of seconds.
 *                                       Default "0,60,60,180,300,600,600,1800" (Q-003: right after UNKNOWN, +1, +2, +5,
 *                                       +10, +20, +30 min, then every 30 min). Each 0..86400, ascending not required.
 *   NAZIR_PAYMENT_REQUERY_LEASE_SEC     how long a claim keeps others away (worker crash ⇒ reclaimable after it).
 *                                       Default 120 (> lookup timeout 10 s + recording). 30..3600.
 *   NAZIR_PAYMENT_REQUERY_BATCH         payments per run. Default 5, 1..100 — lookups run one after another, so batch ×
 *                                       lookup timeout (10 s) should stay under the route's maxDuration (60 s). A run cut
 *                                       short only leaves claims to expire; they are retried after the lease.
 *   NAZIR_PAYMENT_UNKNOWN_ALERT_SEC     diagnostics only: UNKNOWN older than this is counted as "prolonged" in the run
 *                                       summary. Default 1800 (Q-003's 30-minute review threshold). No case is written.
 */
export interface RecoveryConfig {
  scheduleSec: number[];
  leaseSec: number;
  batchSize: number;
  prolongedAfterSec: number;
}

export const DEFAULT_RECOVERY_CONFIG: RecoveryConfig = {
  scheduleSec: [0, 60, 60, 180, 300, 600, 600, 1800],
  leaseSec: 120,
  batchSize: 5,
  prolongedAfterSec: 1800,
};

export class RecoveryConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RecoveryConfigError";
  }
}

function int(raw: string | undefined, name: string, min: number, max: number, dflt: number): number {
  if (raw === undefined || raw.trim() === "") return dflt;
  const t = raw.trim();
  if (!/^[0-9]{1,6}$/.test(t) || Number(t) < min || Number(t) > max) throw new RecoveryConfigError(`${name} must be an integer ${min}..${max}`);
  return Number(t);
}

export function loadRecoveryConfig(env: Record<string, string | undefined>): RecoveryConfig {
  const rawSchedule = env.NAZIR_PAYMENT_REQUERY_SCHEDULE_SEC;
  let scheduleSec = DEFAULT_RECOVERY_CONFIG.scheduleSec;
  if (rawSchedule !== undefined && rawSchedule.trim() !== "") {
    const parts = rawSchedule.split(",").map((s) => s.trim());
    if (parts.length > 50 || parts.some((p) => !/^[0-9]{1,5}$/.test(p) || Number(p) > 86_400))
      throw new RecoveryConfigError("NAZIR_PAYMENT_REQUERY_SCHEDULE_SEC must be 1..50 comma-separated integers 0..86400");
    scheduleSec = parts.map(Number);
  }
  return {
    scheduleSec,
    leaseSec: int(env.NAZIR_PAYMENT_REQUERY_LEASE_SEC, "NAZIR_PAYMENT_REQUERY_LEASE_SEC", 30, 3600, DEFAULT_RECOVERY_CONFIG.leaseSec),
    batchSize: int(env.NAZIR_PAYMENT_REQUERY_BATCH, "NAZIR_PAYMENT_REQUERY_BATCH", 1, 100, DEFAULT_RECOVERY_CONFIG.batchSize),
    prolongedAfterSec: int(env.NAZIR_PAYMENT_UNKNOWN_ALERT_SEC, "NAZIR_PAYMENT_UNKNOWN_ALERT_SEC", 60, 604_800, DEFAULT_RECOVERY_CONFIG.prolongedAfterSec),
  };
}

/** Delay before the re-query that follows `requeryCount` completed attempts (the last interval repeats forever). */
export function requeryDelaySec(cfg: RecoveryConfig, requeryCount: number): number {
  const i = Math.max(0, Math.min(requeryCount, cfg.scheduleSec.length - 1));
  return cfg.scheduleSec[i];
}

/** Absolute elapsed offset from UNKNOWN onset, with the final interval repeating. */
export function requeryElapsedSec(cfg: RecoveryConfig, attemptIndex: number): number {
  const n=Math.max(0,attemptIndex);
  const last=cfg.scheduleSec.length-1;
  return cfg.scheduleSec.slice(0,Math.min(n,last)+1).reduce((sum,delay)=>sum+delay,0)+Math.max(0,n-last)*cfg.scheduleSec[last];
}
