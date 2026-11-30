import { checkCronAuthorization } from "@/server/jobs/cron-auth";
import { isSheetsPilotPreview } from "@/server/outbox/sheets-preview";
import { runSheetsPreviewOrder } from "@/server/outbox/sheets-preview-worker";

export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(request: Request) {
  const env = process.env;
  const headers = { "Cache-Control": "no-store" };
  const orderId = env.NAZIR_SHEETS_PILOT_ORDER_ID;
  if (!isSheetsPilotPreview(env) || env.NAZIR_RUNTIME_ENV !== "test" ||
      env.NAZIR_SHEETS_PILOT_WRITE_ENABLED !== "true" || !orderId) {
    return new Response(null, { status: 404, headers });
  }
  const access = checkCronAuthorization(request.headers, env.NAZIR_SHEETS_PILOT_WRITE_SECRET);
  if (!access.ok) return Response.json({ code: access.code }, { status: access.status, headers });
  try {
    return Response.json(await runSheetsPreviewOrder(orderId), { headers });
  } catch {
    return Response.json({ code: "SHEETS_PILOT_RUN_FAILED" }, { status: 502, headers });
  }
}
