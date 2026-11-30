import "server-only";
import { assertDatabaseMatchesEnv } from "../config/database-config";
import { getPrisma } from "../db/client";
import type { SqlExecutor } from "../db/sql";
import { RecoverableOutboxRepository } from "./failure-repository";
import { GoogleServiceAuth } from "./google-service-auth";
import { isSheetsPilotPreview, sheetsPreviewConfig } from "./sheets-preview";
import { GoogleSheetsAtomicTransport } from "./sheets-transport";
import { PILOT_HEADER, PilotGoogleSheetsAdapter } from "./sheets-writer";
import { runOutboxBatch } from "./worker";

/** Manual pilot composition. Run one event for a specifically approved synthetic order. */
export async function runSheetsPreviewOrder(orderId: string) {
  const env = process.env;
  if (!isSheetsPilotPreview(env) || env.NAZIR_RUNTIME_ENV !== "test" ||
      env.NAZIR_SHEETS_PILOT_WRITE_ENABLED !== "true" ||
      orderId !== env.NAZIR_SHEETS_PILOT_ORDER_ID) {
    throw new Error("SHEETS_PILOT_DISABLED");
  }
  const db = assertDatabaseMatchesEnv("test", env.DATABASE_URL);
  if (db.host !== env.NAZIR_SHEETS_PILOT_DB_HOST || db.database !== env.NAZIR_SHEETS_PILOT_DB_NAME ||
      !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(orderId)) {
    throw new Error("SHEETS_PILOT_TARGET_INVALID");
  }

  const config = sheetsPreviewConfig(env);
  const tabId = env.NAZIR_SHEETS_PILOT_TAB_ID ?? "";
  const capacity = env.NAZIR_SHEETS_PILOT_ROW_CAPACITY ?? "";
  const sequence = env.NAZIR_SHEETS_PILOT_FIRST_SEQUENCE ?? "";
  if (config.spreadsheetId !== env.NAZIR_SHEETS_PILOT_APPROVED_SPREADSHEET_ID ||
      !/^\d{1,15}$/.test(tabId) || !/^[1-9]\d{0,5}$/.test(capacity) ||
      !/^[1-9]\d{0,17}$/.test(sequence)) {
    throw new Error("SHEETS_PILOT_TARGET_INVALID");
  }
  const sheet = { sheetId: Number(tabId), rowCapacity: Number(capacity) };
  const auth = new GoogleServiceAuth(config);
  const store = new GoogleSheetsAtomicTransport({ ...config, ...sheet }, auth);
  const mirror = new PilotGoogleSheetsAdapter(store, {
    ...sheet, firstSequence: BigInt(sequence), environment: "preview",
  });
  // Verify the approved tab and header before leasing an event.
  const { header } = await store.readSlot(1);
  if (header.length !== PILOT_HEADER.length || !PILOT_HEADER.every((key, index) => key === header[index])) {
    throw new Error("SHEET_HEADER_INVALID");
  }
  const sql: SqlExecutor = (query, params) => getPrisma().$queryRawUnsafe(query, ...params);
  return runOutboxBatch(new RecoverableOutboxRepository(sql, orderId), mirror, {
    leaseMs: 60_000, maxAttempts: 3, baseDelayMs: 15_000, maxDelayMs: 120_000,
  }, 1);
}
