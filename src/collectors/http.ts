export class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly cloudflareChallenge = false,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

interface JsonRequest {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: unknown;
  /** Form-encoded body, for OAuth token endpoints. */
  form?: Record<string, string>;
  timeoutMs?: number;
}

const SECRET_NAMES = "access_token|refresh_token|id_token|client_secret|private_key|assertion|appsecret_proof|x-goog-api-key|x-gathered-type-insights|api_key|key|token";
const SECRET_PARAMS = new RegExp(`\\b(${SECRET_NAMES})=[^&\\s"]+`, "gi");
const SECRET_FIELDS = new RegExp(String.raw`"(${SECRET_NAMES})"\s*:\s*"(?:\\.|[^"\\])*"`, "gi");
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi;

/**
 * Removes credentials from text before it is logged or stored: query parameters, JSON fields
 * and authorization values. An error from a source can echo back what it was sent.
 */
export function redact(text: string) {
  return text
    .replace(SECRET_PARAMS, "$1=[redacted]")
    .replace(SECRET_FIELDS, '"$1":"[redacted]"')
    .replace(BEARER, "$1 [redacted]");
}

/** Tokens never travel in clear text: only https, or plain http to this machine during development. */
export function assertHttps(url: string) {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("Not a valid URL");
  }
  const local = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || parsed.hostname === "[::1]";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && local)) {
    throw new Error(`Refusing to send credentials to ${parsed.protocol}//${parsed.host}: use https`);
  }
}

export async function requestJson<T>(fetchImpl: typeof fetch, url: string, request: JsonRequest = {}): Promise<T> {
  const headers: Record<string, string> = { accept: "application/json", ...request.headers };
  let body: string | undefined;
  if (request.form) {
    headers["content-type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(request.form).toString();
  } else if (request.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(request.body);
  }

  assertHttps(url);
  const response = await fetchImpl(url, {
    method: request.method ?? (body ? "POST" : "GET"),
    headers,
    body,
    // Credentials are sent to the host that was asked, never on to wherever it points.
    redirect: "error",
    signal: AbortSignal.timeout(request.timeoutMs ?? 30_000),
  });
  const where = redact(url.split("?")[0]);
  const status = response.status;
  if (response.headers.get("cf-mitigated") === "challenge") {
    const rayId = response.headers.get("cf-ray");
    const reference = rayId && /^[0-9a-f]{16}(?:-[a-z]{3})?$/i.test(rayId) ? ` (Ray ID ${rayId})` : "";
    await response.body?.cancel().catch(() => undefined);
    throw new HttpError(`Cloudflare challenged the request to ${where} (HTTP ${status})${reference}.`, status, true);
  }

  const text = await response.text();
  if (!response.ok) {
    const html = /^text\/html\b/i.test(response.headers.get("content-type") ?? "") || /^\s*<(?:!doctype\s+html|html)\b/i.test(text);
    const edgeToken = new Headers(headers).get("x-gathered-type-insights");
    const detail = html
      ? "an HTML error page"
      : redact(edgeToken ? text.replaceAll(edgeToken, "[redacted]") : text).trim().slice(0, 300);
    throw new HttpError(`${where} returned HTTP ${status}${detail ? `: ${detail}` : ""}`, status);
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new HttpError(`${where} returned a non-JSON response`, status);
  }
}

export function errorMessage(error: unknown) {
  return redact(error instanceof Error ? error.message : String(error));
}

/** Splits a comma or newline separated environment value. */
export function listEnv(value: string | undefined) {
  return (value ?? "")
    .split(/[,\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}
