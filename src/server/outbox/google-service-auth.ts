import { createPrivateKey, createSign, type KeyObject } from "node:crypto";

const endpoint = "https://oauth2.googleapis.com/token";
const encode = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url");
export interface GoogleServiceConfig { clientEmail: string; privateKey: string; timeoutMs: number; readOnly?: boolean; }
export interface GoogleTokenSource { getToken(): Promise<string>; }

/** Preview service-account token exchange. Credentials are injected from secret storage. */
export class GoogleServiceAuth implements GoogleTokenSource {
  private readonly key: KeyObject;
  private cached?: { token: string; expiresAt: number };
  private pending?: Promise<string>;
  constructor(private readonly config: GoogleServiceConfig, private readonly request: typeof fetch = fetch, private readonly now: () => number = Date.now) {
    if (!/^[A-Za-z0-9_.-]+@[A-Za-z0-9.-]+\.iam\.gserviceaccount\.com$/.test(config.clientEmail) ||
      !Number.isInteger(config.timeoutMs) || config.timeoutMs < 1 || config.timeoutMs > 120000) throw new Error("GOOGLE_AUTH_CONFIG_INVALID");
    try {
      this.key = createPrivateKey(config.privateKey.replace(/\\n/g, "\n"));
      if (this.key.asymmetricKeyType !== "rsa") throw new Error();
    } catch { throw new Error("GOOGLE_AUTH_CONFIG_INVALID"); }
  }
  async getToken(): Promise<string> {
    if (this.cached && this.cached.expiresAt > this.now() + 60000) return this.cached.token;
    this.pending ??= this.refresh().finally(() => { this.pending = undefined; });
    return this.pending;
  }
  private async refresh(): Promise<string> {
    const started = this.now();
    const iat = Math.floor(started / 1000);
    const scope = this.config.readOnly
      ? "https://www.googleapis.com/auth/spreadsheets.readonly"
      : "https://www.googleapis.com/auth/spreadsheets";
    const unsigned = encode({ alg: "RS256", typ: "JWT" }) + "." + encode({ iss: this.config.clientEmail, scope, aud: endpoint, iat, exp: iat + 3600 });
    const signature = createSign("RSA-SHA256").update(unsigned).sign(this.key).toString("base64url");
    const body = new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: unsigned + "." + signature });
    let response: Response;
    try {
      response = await this.request(endpoint, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body, signal: AbortSignal.timeout(this.config.timeoutMs), redirect: "error" });
    } catch { throw new Error("GOOGLE_TOKEN_REQUEST_FAILED"); }
    if (!response.ok) throw new Error("GOOGLE_TOKEN_REQUEST_FAILED");
    let parsed: unknown;
    try { parsed = await response.json(); } catch { throw new Error("GOOGLE_TOKEN_RESPONSE_INVALID"); }
    if (!parsed || typeof parsed !== "object") throw new Error("GOOGLE_TOKEN_RESPONSE_INVALID");
    const p = parsed as Record<string, unknown>;
    if (typeof p.access_token !== "string" || !/^[!-~]{1,8192}$/.test(p.access_token) ||
      typeof p.token_type !== "string" || p.token_type.toLowerCase() !== "bearer" ||
      typeof p.expires_in !== "number" || !Number.isInteger(p.expires_in) || p.expires_in < 1 || p.expires_in > 3600)
      throw new Error("GOOGLE_TOKEN_RESPONSE_INVALID");
    const expiresAt = started + p.expires_in * 1000;
    if (expiresAt <= this.now()) throw new Error("GOOGLE_TOKEN_RESPONSE_EXPIRED");
    this.cached = { token: p.access_token, expiresAt };
    return p.access_token;
  }
}
