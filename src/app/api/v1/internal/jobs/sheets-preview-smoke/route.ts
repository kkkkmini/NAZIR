import { handleSheetsPreviewSmoke } from "@/server/outbox/sheets-preview";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return handleSheetsPreviewSmoke(request, process.env);
}
