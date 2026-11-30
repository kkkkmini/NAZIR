import { checkCronAuthorization } from "../jobs/cron-auth";
import { GoogleServiceAuth } from "./google-service-auth";
import { GoogleSheetsReader } from "./sheets-reader";

const timeoutMs = 5000;
const legacyBranch = "gpt/nazir-step9-outbox";
const integrationBranch = "claude/nazir-integration";
const sheetName = "Orders";
type Env = Record<string, string | undefined>;

export function isSheetsPilotPreview(env: Env): boolean {
  if (env.VERCEL_ENV !== "preview") return false;
  if (env.VERCEL_GIT_COMMIT_REF === legacyBranch) return true;
  return env.VERCEL_GIT_COMMIT_REF === integrationBranch &&
    env.NAZIR_SHEETS_INTEGRATION_PREVIEW_ENABLED === "true";
}

export function sheetsPreviewConfig(env: Env) {
  const clientEmail = env.GOOGLE_SHEETS_CLIENT_EMAIL;
  const privateKey = env.GOOGLE_SHEETS_PRIVATE_KEY;
  const spreadsheetId = env.GOOGLE_SHEETS_SPREADSHEET_ID;
  if (!clientEmail || !privateKey || !spreadsheetId || !/^[A-Za-z0-9_-]+$/.test(spreadsheetId)) {
    throw new Error("SHEETS_PREVIEW_CONFIG_INVALID");
  }
  return { clientEmail, privateKey, spreadsheetId, sheetName, timeoutMs };
}

export async function handleSheetsPreviewSmoke(
  request: Request,
  env: Env,
  fetchGoogle: typeof fetch = fetch,
): Promise<Response> {
  const headers = { "Cache-Control": "no-store" };
  if (!isSheetsPilotPreview(env) || !env.NAZIR_SHEETS_SMOKE_SECRET) {
    return new Response(null, { status: 404, headers });
  }
  const access = checkCronAuthorization(request.headers, env.NAZIR_SHEETS_SMOKE_SECRET);
  if (!access.ok) return Response.json({ code: access.code }, { status: access.status, headers });

  let stage = "configuration";
  try {
    const config = sheetsPreviewConfig(env);
    if (env.VERCEL_GIT_COMMIT_REF === integrationBranch &&
        config.spreadsheetId !== env.NAZIR_SHEETS_PILOT_APPROVED_SPREADSHEET_ID) {
      throw new Error("SHEETS_PREVIEW_TARGET_INVALID");
    }
    const auth = new GoogleServiceAuth({ ...config, readOnly: true }, fetchGoogle);
    stage = "token";
    const token = await auth.getToken();
    stage = "read";
    const reader = new GoogleSheetsReader(
      { ...config, range: `'${config.sheetName}'!A1:L1` },
      async () => token,
      fetchGoogle,
    );
    await reader.read();
    return Response.json({ token: "ok", read: "ok" }, { headers });
  } catch {
    return Response.json({ code: "SHEETS_SMOKE_FAILED", stage }, { status: 502, headers });
  }
}
