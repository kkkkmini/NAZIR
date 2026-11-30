import { handleSheetsPreviewSmoke } from "@/server/outbox/sheets-preview";

export async function POST(request: Request) {
  return handleSheetsPreviewSmoke(request, process.env);
}
