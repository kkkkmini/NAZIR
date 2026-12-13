/**
 * A-1 local/test-only loader: Lumina Art Hall 200-seat layout × 6 sessions from the Track B workbook drafts
 * (docs/project/tracks/b-performance-data, final handoff d6db598).
 *
 * This is NOT an operational import. Track B data is PENDING_APPROVAL; production/staging import is Track F's job and
 * needs separate approval. The seed guard refuses anything other than NAZIR_RUNTIME_ENV=local|test with a matching
 * local database name, exactly like `prisma db seed`.
 *
 * Mapping (TRACK_A_LAYOUT_HANDOFF / TRACK_B_TO_A_FINAL_HANDOFF):
 *   seats.svg_seat_id = proposed_svg_seat_id (seat-a-01 …), seat_label = "A열 1번"
 *   session_seats.status = db_status (ONLINE → AVAILABLE, RESERVE → BLOCKED); price = final_price_krw (40000)
 * Sessions keep the real 2027-02 start times. Sales status ON_SALE and show sales window opened "now" are TEST values so
 * the booking flow can run locally; they are not a sales-open decision.
 *
 * Idempotent (deterministic ids, ON CONFLICT DO NOTHING). Run:
 *   set -a; . ./.env.local; set +a; npx tsx scripts/a1-local-lumina-test-data.ts
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { assertDevSeedAllowed } from "../src/server/db/seed-guard";
import { buildPgPoolConfig } from "../src/server/db/pg-adapter";

const DATA = join(__dirname, "..", "docs", "project", "tracks", "b-performance-data");

function detUuid(key: string): string {
  const h = createHash("sha1").update(`nazir-a1-lumina-local:${key}`).digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}

function csv(file: string): Record<string, string>[] {
  const [head, ...rows] = readFileSync(join(DATA, file), "utf8").trim().split(/\r?\n/);
  const cols = head.split(",");
  return rows.map((r) => {
    const v = r.split(",");
    if (v.length !== cols.length) throw new Error(`${file}: unexpected column count`);
    return Object.fromEntries(cols.map((c, i) => [c, v[i]]));
  });
}

async function main() {
  const { runtimeEnv, database, variable, url } = assertDevSeedAllowed(process.env);
  const seats = csv("seat-inventory.workbook-draft.csv");
  const sessions = csv("sessions.actual-draft.csv");
  const inventory = csv("session-inventory.actual-draft.csv");
  if (seats.length !== 200 || sessions.length !== 6 || inventory.length !== 1200) throw new Error("Track B data counts changed; re-check before loading");

  const VENUE_ID = detUuid("venue");
  const SHOW_ID = detUuid("show");
  const prisma = new PrismaClient({ adapter: new PrismaPg(buildPgPoolConfig(url, variable)) });
  try {
    await prisma.$transaction(async (tx) => {
      // Only one PUBLISHED show may exist for the single-show audience pages; hide the generic DEV seed if present.
      await tx.show.updateMany({ where: { slug: "dev-seed-musical", status: "PUBLISHED" }, data: { status: "DRAFT" } });
      await tx.venue.createMany({
        data: [{ id: VENUE_ID, name: "루미나아트홀", address: "서울 종로구 대학로8가길 52, 3층", seatMapVersion: "lumina-final_250407-basic" }],
        skipDuplicates: true,
      });
      await tx.show.createMany({
        data: [{ id: SHOW_ID, venueId: VENUE_ID, title: "나지르", slug: "nazir", description: null, status: "PUBLISHED", salesOpensAt: new Date(Date.now() - 60_000) }],
        skipDuplicates: true,
      });
      await tx.showSession.createMany({
        data: sessions.map((s) => ({
          id: detUuid(`session:${s.session_key}`),
          showId: SHOW_ID,
          venueId: VENUE_ID,
          startsAt: new Date(s.starts_at_kst),
          endsAt: new Date(s.ends_at_kst),
          salesStatus: "ON_SALE",
          maxSeatsPerOrder: 10,
        })),
        skipDuplicates: true,
      });
      await tx.seat.createMany({
        data: seats.map((s) => ({
          id: detUuid(`seat:${s.proposed_svg_seat_id}`),
          venueId: VENUE_ID,
          svgSeatId: s.proposed_svg_seat_id,
          sectionName: s.section_name || null,
          rowLabel: s.row_label,
          seatNumber: s.seat_number,
          seatLabel: s.seat_label,
        })),
        skipDuplicates: true,
      });
      await tx.sessionSeat.createMany({
        data: inventory.map((i) => {
          if (i.db_status !== "AVAILABLE" && i.db_status !== "BLOCKED") throw new Error("unexpected db_status");
          return {
            id: detUuid(`session-seat:${i.session_key}:${i.svg_seat_id}`),
            showSessionId: detUuid(`session:${i.session_key}`),
            seatId: detUuid(`seat:${i.svg_seat_id}`),
            venueId: VENUE_ID,
            price: BigInt(i.final_price_krw),
            status: i.db_status,
            // Synthetic local/test fixture only: reserve allocation is explicit in the inventory, never inferred from color or all BLOCKED seats.
            reserveReleaseEligible: i.allocation === "RESERVE" && i.db_status === "BLOCKED",
          };
        }),
        skipDuplicates: true,
      });
    });
    const [s, seatCount, ss, avail] = await Promise.all([
      prisma.showSession.count({ where: { showId: SHOW_ID } }),
      prisma.seat.count({ where: { venueId: VENUE_ID } }),
      prisma.sessionSeat.count({ where: { venueId: VENUE_ID } }),
      prisma.sessionSeat.count({ where: { venueId: VENUE_ID, status: "AVAILABLE" } }),
    ]);
    console.log(`[a1-lumina] ${runtimeEnv}/${database.database}: sessions=${s} seats=${seatCount} session_seats=${ss} available=${avail} (LOCAL TEST DATA)`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error("[a1-lumina] failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
