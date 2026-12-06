import { connection } from "next/server";
import { adminReadDeps } from "@/server/admin/read-app-deps";
import { failure, response, token, unauthorized, unavailable } from "@/server/admin/auth-route";
import { requireAdminInTx } from "@/server/admin/session-store";
import { readTicketSales } from "@/server/admin/ticket-sales";
import { isValidToken } from "@/server/lib/cookies";

export async function GET(request: Request) {
  await connection();
  try {
    const deps = adminReadDeps(request);
    if (!deps.allowPasswordOnly) return unavailable();
    const session = token(request);
    if (!isValidToken(session)) return unauthorized();
    const data = await deps.tx(async tx =>
      await requireAdminInTx(tx, session, "READ", deps.allowPasswordOnly)
        ? readTicketSales(tx)
        : null,
    );
    return data ? response(data, 200) : unauthorized();
  } catch (error) {
    return failure(error);
  }
}
