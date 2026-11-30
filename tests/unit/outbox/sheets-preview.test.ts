import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { handleSheetsPreviewSmoke } from "../../../src/server/outbox/sheets-preview";
import { PILOT_HEADER } from "../../../src/server/outbox/sheets-writer";

const secret = "synthetic-smoke-secret-for-testing-only";
const preview = {
  VERCEL_ENV: "preview",
  VERCEL_GIT_COMMIT_REF: "gpt/nazir-step9-outbox",
  NAZIR_SHEETS_SMOKE_SECRET: secret,
};
const request = (bearer: string) => new Request("https://example.test", {
  method: "POST",
  headers: { Authorization: `Bearer ${bearer}` },
});

describe("Sheets Preview smoke", () => {
  it("rejects other environments, branches, and callers before contacting Google", async () => {
    const google = vi.fn<typeof fetch>();
    for (const env of [{ ...preview, VERCEL_ENV: "production" },
      { ...preview, VERCEL_GIT_COMMIT_REF: "other" },
      { ...preview, NAZIR_SHEETS_SMOKE_SECRET: undefined }]) {
      expect((await handleSheetsPreviewSmoke(request(secret), env, google)).status).toBe(404);
    }
    expect((await handleSheetsPreviewSmoke(request("wrong"), preview, google)).status).toBe(401);
    expect(google).not.toHaveBeenCalled();
  });

  it("exchanges a read-only token, reads only the header, and returns status only", async () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const env = {
      ...preview,
      GOOGLE_SHEETS_CLIENT_EMAIL: "pilot@example.iam.gserviceaccount.com",
      GOOGLE_SHEETS_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      GOOGLE_SHEETS_SPREADSHEET_ID: "synthetic-sheet",
    };
    const google = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ access_token: "fake-token", token_type: "Bearer", expires_in: 3600 }))
      .mockResolvedValueOnce(Response.json({ values: [PILOT_HEADER] }));
    const result = await handleSheetsPreviewSmoke(request(secret), env, google);
    expect(result.status).toBe(200);
    expect(result.headers.get("Cache-Control")).toBe("no-store");
    expect(await result.json()).toEqual({ token: "ok", read: "ok" });
    const body = google.mock.calls[0][1]?.body as URLSearchParams;
    const [, claims] = body.get("assertion")!.split(".");
    expect(JSON.parse(Buffer.from(claims, "base64url").toString()).scope)
      .toBe("https://www.googleapis.com/auth/spreadsheets.readonly");
    expect(decodeURIComponent(String(google.mock.calls[1][0]))).toContain("/values/'Orders'!A1:L1");
  });
});
