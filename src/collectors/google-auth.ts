import { createSign } from "node:crypto";
import { requestJson } from "./http";

const TOKEN_URL = "https://oauth2.googleapis.com/token";

interface ServiceAccountKey {
  client_email: string;
  private_key: string;
}

/** Accepts the key file as raw JSON or base64, since multi-line secrets are awkward in a host's env editor. */
export function parseServiceAccount(value: string | undefined): ServiceAccountKey | null {
  if (!value?.trim()) return null;
  const trimmed = value.trim();
  const json = trimmed.startsWith("{") ? trimmed : Buffer.from(trimmed, "base64").toString("utf8");
  let parsed: Partial<ServiceAccountKey>;
  try {
    parsed = JSON.parse(json) as Partial<ServiceAccountKey>;
  } catch {
    throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON is neither JSON nor base64-encoded JSON");
  }
  if (!parsed.client_email || !parsed.private_key) {
    throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON is missing client_email or private_key");
  }
  return { client_email: parsed.client_email, private_key: parsed.private_key.replace(/\\n/g, "\n") };
}

function base64Url(value: string | Buffer) {
  return Buffer.from(value).toString("base64url");
}

/** Signs the service account's own JWT and trades it for an access token, as Google's OAuth docs describe. */
export async function serviceAccountToken(fetchImpl: typeof fetch, value: string | undefined, scopes: string[], now = new Date()): Promise<string> {
  const key = parseServiceAccount(value);
  if (!key) throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON is not set");
  const issuedAt = Math.floor(now.getTime() / 1000);
  const unsigned = [
    base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" })),
    base64Url(
      JSON.stringify({ iss: key.client_email, scope: scopes.join(" "), aud: TOKEN_URL, iat: issuedAt, exp: issuedAt + 3600 }),
    ),
  ].join(".");
  const signature = createSign("RSA-SHA256").update(unsigned).sign(key.private_key);
  const response = await requestJson<{ access_token?: string }>(fetchImpl, TOKEN_URL, {
    form: { grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${base64Url(signature)}` },
  });
  if (!response.access_token) throw new Error("Google did not return an access token for the service account");
  return response.access_token;
}

export async function refreshAccessToken(
  fetchImpl: typeof fetch,
  credentials: { clientId: string; clientSecret: string; refreshToken: string },
): Promise<string> {
  const response = await requestJson<{ access_token?: string }>(fetchImpl, TOKEN_URL, {
    form: {
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
      refresh_token: credentials.refreshToken,
      grant_type: "refresh_token",
    },
  });
  if (!response.access_token) throw new Error("Google did not return an access token for the refresh token");
  return response.access_token;
}

export function bearer(token: string) {
  return { authorization: `Bearer ${token}` };
}
