import type { SeatView } from "@/server/seats/seat-types";
import { bindVenueLayout, type BindFailure, type BoundCell as VenueCell } from "@/components/venue/layout";

export { LUMINA_LAYOUT_VERSION, layoutFor } from "@/components/venue/layout";

export type BoundCell = VenueCell<SeatView>;
export type LayoutBinding =
  | { ok: true; version: string; cells: BoundCell[]; missing: number }
  | { ok: false; reason: BindFailure };

export function bindLayout(version: string | null, seats: readonly SeatView[]): LayoutBinding {
  const binding = bindVenueLayout(version, seats, (seat) => seat.sessionSeatId);
  if (!binding.ok) return binding;
  return { ok: true, version: binding.layout.version, cells: binding.cells, missing: binding.missing };
}
