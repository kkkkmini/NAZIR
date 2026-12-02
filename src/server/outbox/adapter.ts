import type { Cell, OrderPatch } from "./projection";

export type ApplyResult = "APPLIED" | "DUPLICATE" | "SUPERSEDED";
/** Implementations must prevent stale writes even after an ambiguous response or expired worker lease.
 * A non-atomic read/write adapter does not satisfy this contract. */
export interface MirrorAdapter {
  apply(patch: OrderPatch): Promise<ApplyResult>;
  /** Strict adapters prove that a newer acknowledged row actually includes the older event. No write. */
  verifySupersession?(patch: OrderPatch): Promise<void>;
}
export interface MirrorRow {
  version: bigint;
  fields: Readonly<Record<string, Cell>>;
}
/** In-memory reference implementation, not a production Sheets adapter. */
export class MockMirrorAdapter implements MirrorAdapter {
  private readonly rows = new Map<string, MirrorRow & {lastPatch: Readonly<Record<string, Cell>>}>();
  async apply(patch: OrderPatch): Promise<ApplyResult> {
    const prior = this.rows.get(patch.orderNumber);
    if (prior && prior.version > patch.version) return "SUPERSEDED";
    if (prior && prior.version === patch.version) {
      const keys = Object.keys(patch.fields);
      if (keys.length !== Object.keys(prior.lastPatch).length || keys.some(k => !Object.hasOwn(prior.lastPatch, k) || prior.lastPatch[k] !== patch.fields[k])) throw new Error("MIRROR_VERSION_CONFLICT");
      return "DUPLICATE";
    }
    // Partial snapshots must not skip a predecessor or silently create incomplete rows.
    if (patch.version !== (prior?.version ?? BigInt(0)) + BigInt(1)) throw new Error("MIRROR_VERSION_GAP");
    this.rows.set(patch.orderNumber, {version: patch.version, fields: {...prior?.fields, ...patch.fields}, lastPatch: {...patch.fields}});
    return "APPLIED";
  }
  read(orderNumber: string): MirrorRow | undefined {
    const row = this.rows.get(orderNumber);
    return row && {version: row.version, fields: {...row.fields}};
  }
}
