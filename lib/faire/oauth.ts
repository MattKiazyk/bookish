const FAIRE_AUTHORIZE_URL = "https://faire.com/oauth2/authorize";
const FAIRE_TOKEN_URL =
  "https://www.faire.com/api/external-api-oauth2/token";
const FAIRE_REVOKE_URL =
  "https://www.faire.com/api/external-api-oauth2/revoke";
const FAIRE_OAUTH_CALLBACK_PATH = "/api/faire/oauth/callback";
const FAIRE_OAUTH_SCOPES = ["READ_ORDERS", "READ_PRODUCTS"] as const;
const STATE_MAX_AGE_SECONDS = 10 * 60;
const TOKEN_REQUEST_TIMEOUT_MS = 15_000;
const MAX_ACCESS_TOKEN_LENGTH = 4_096;
const MAX_COOKIE_VALUE_LENGTH = 8_192;
const COOKIE_KEY_CONTEXT = "bookishbirdco:faire-oauth-cookie-key:v1";
const COOKIE_AAD = "bookishbirdco:faire-oauth-token:v1";
const LEGACY_COOKIE_KEY_CONTEXT = "orderloom:faire-oauth-cookie-key:v1";
const LEGACY_COOKIE_AAD = "orderloom:faire-oauth-token:v1";
const LEGACY_FAIRE_OAUTH_TOKEN_COOKIE = "orderloom_faire_oauth_token";

export const FAIRE_OAUTH_TOKEN_COOKIE = "bookishbirdco_faire_oauth_token";
export const FAIRE_OAUTH_STATE_COOKIE = "bookishbirdco_faire_oauth_state";

interface EncryptedTokenPayload {
  v: 1;
  access_token: string;
}

export interface FaireOAuthConfiguration {
  applicationId: string;
  applicationSecret: string;
  redirectUrl: string;
  secureCookies: boolean;
}

export interface FaireOAuthToken {
  accessToken: string;
  expiresIn: number | null;
}

export class FaireOAuthError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = "FaireOAuthError";
    this.code = code;
    this.status = status;
  }
}

function requiredEnvironmentValue(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new FaireOAuthError(
      "FAIRE_OAUTH_NOT_CONFIGURED",
      `Faire OAuth is not configured. Add ${name} to the server environment.`,
      503,
    );
  }

  return value;
}

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return (
    normalized === "localhost" ||
    normalized === "127.0.0.1" ||
    normalized === "[::1]" ||
    normalized === "::1"
  );
}

function validateRedirectUrl(value: string, requestUrl: URL): URL {
  let redirectUrl: URL;
  try {
    redirectUrl = new URL(value);
  } catch {
    throw new FaireOAuthError(
      "FAIRE_OAUTH_INVALID_REDIRECT_URL",
      "FAIRE_OAUTH_REDIRECT_URL must be a valid absolute URL.",
      503,
    );
  }

  if (redirectUrl.protocol !== "https:" && redirectUrl.protocol !== "http:") {
    throw new FaireOAuthError(
      "FAIRE_OAUTH_INVALID_REDIRECT_URL",
      "FAIRE_OAUTH_REDIRECT_URL must use HTTP or HTTPS.",
      503,
    );
  }
  if (redirectUrl.protocol === "http:" && !isLoopbackHostname(redirectUrl.hostname)) {
    throw new FaireOAuthError(
      "FAIRE_OAUTH_INSECURE_REDIRECT_URL",
      "Faire OAuth requires HTTPS except on the local loopback interface.",
      503,
    );
  }
  if (redirectUrl.origin !== requestUrl.origin) {
    throw new FaireOAuthError(
      "FAIRE_OAUTH_REDIRECT_ORIGIN_MISMATCH",
      "FAIRE_OAUTH_REDIRECT_URL must use the same origin as this app.",
      503,
    );
  }
  if (
    redirectUrl.pathname !== FAIRE_OAUTH_CALLBACK_PATH ||
    redirectUrl.search !== "" ||
    redirectUrl.hash !== ""
  ) {
    throw new FaireOAuthError(
      "FAIRE_OAUTH_INVALID_REDIRECT_URL",
      `FAIRE_OAUTH_REDIRECT_URL must end at ${FAIRE_OAUTH_CALLBACK_PATH} without a query or fragment.`,
      503,
    );
  }

  return redirectUrl;
}

export function getFaireOAuthConfiguration(
  incomingRequestUrl: string,
): FaireOAuthConfiguration {
  const requestUrl = new URL(incomingRequestUrl);
  const applicationId = requiredEnvironmentValue("FAIRE_APPLICATION_ID");
  const applicationSecret = requiredEnvironmentValue("FAIRE_APPLICATION_SECRET");
  const configuredRedirectUrl = process.env.FAIRE_OAUTH_REDIRECT_URL?.trim();

  if (!configuredRedirectUrl && !isLoopbackHostname(requestUrl.hostname)) {
    throw new FaireOAuthError(
      "FAIRE_OAUTH_REDIRECT_URL_REQUIRED",
      "FAIRE_OAUTH_REDIRECT_URL is required outside local loopback development.",
      503,
    );
  }

  const redirectUrl = validateRedirectUrl(
    configuredRedirectUrl ||
      new URL(FAIRE_OAUTH_CALLBACK_PATH, requestUrl).toString(),
    requestUrl,
  );

  return {
    applicationId,
    applicationSecret,
    redirectUrl: redirectUrl.toString(),
    secureCookies: requestUrl.protocol === "https:",
  };
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new TypeError("Invalid base64url value.");
  }

  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function randomBase64Url(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

async function deriveTokenCookieKey(context: string): Promise<CryptoKey> {
  const applicationSecret = process.env.FAIRE_APPLICATION_SECRET?.trim();
  const configuredKey = process.env.FAIRE_OAUTH_COOKIE_KEY?.trim();
  const keyMaterial = configuredKey || applicationSecret;
  if (!keyMaterial) {
    throw new FaireOAuthError(
      "FAIRE_OAUTH_NOT_CONFIGURED",
      "Faire OAuth cookie encryption requires FAIRE_APPLICATION_SECRET.",
      503,
    );
  }

  const encodedMaterial = new TextEncoder().encode(
    `${context}\u0000${keyMaterial}`,
  );
  const digest = await crypto.subtle.digest("SHA-256", encodedMaterial);

  return crypto.subtle.importKey(
    "raw",
    digest,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
}

export function createFaireOAuthState(): string {
  return randomBase64Url(32);
}

export function faireOAuthStatesMatch(
  expected: string | undefined,
  actual: string | null,
): boolean {
  if (!expected || !actual) {
    return false;
  }

  const expectedBytes = new TextEncoder().encode(expected);
  const actualBytes = new TextEncoder().encode(actual);
  if (expectedBytes.length !== actualBytes.length) {
    return false;
  }

  let difference = 0;
  for (let index = 0; index < expectedBytes.length; index += 1) {
    difference |= expectedBytes[index] ^ actualBytes[index];
  }
  return difference === 0;
}

export function buildFaireAuthorizationUrl(
  configuration: FaireOAuthConfiguration,
  state: string,
): string {
  const url = new URL(FAIRE_AUTHORIZE_URL);
  url.searchParams.set("applicationId", configuration.applicationId);
  url.searchParams.set("redirectUrl", configuration.redirectUrl);
  url.searchParams.set("state", state);
  for (const scope of FAIRE_OAUTH_SCOPES) {
    url.searchParams.append("scope", scope);
  }
  return url.toString();
}

export function readCookieValue(
  cookieHeader: string | null,
  name: string,
): string | undefined {
  if (!cookieHeader) {
    return undefined;
  }

  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== name) {
      continue;
    }

    const value = part.slice(separator + 1).trim();
    try {
      return decodeURIComponent(value);
    } catch {
      return undefined;
    }
  }

  return undefined;
}

export function hasFaireAccessTokenCookie(cookieHeader: string | null): boolean {
  if (!cookieHeader) return false;

  const tokenCookieNames = new Set([
    FAIRE_OAUTH_TOKEN_COOKIE,
    LEGACY_FAIRE_OAUTH_TOKEN_COOKIE,
  ]);

  return cookieHeader.split(";").some((part) => {
    const separator = part.indexOf("=");
    return (
      separator >= 0 && tokenCookieNames.has(part.slice(0, separator).trim())
    );
  });
}

function serializeCookie(
  name: string,
  value: string,
  options: {
    maxAge?: number;
    path: string;
    secure: boolean;
  },
): string {
  const segments = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${options.path}`,
    "HttpOnly",
    "SameSite=Lax",
  ];

  if (options.secure) {
    segments.push("Secure");
  }
  if (options.maxAge !== undefined) {
    segments.push(`Max-Age=${Math.max(0, Math.trunc(options.maxAge))}`);
  }

  return segments.join("; ");
}

export function serializeFaireOAuthStateCookie(
  state: string,
  secure: boolean,
): string {
  return serializeCookie(FAIRE_OAUTH_STATE_COOKIE, state, {
    maxAge: STATE_MAX_AGE_SECONDS,
    path: FAIRE_OAUTH_CALLBACK_PATH,
    secure,
  });
}

export function serializeClearedFaireOAuthStateCookie(secure: boolean): string {
  return serializeCookie(FAIRE_OAUTH_STATE_COOKIE, "", {
    maxAge: 0,
    path: FAIRE_OAUTH_CALLBACK_PATH,
    secure,
  });
}

export async function serializeFaireAccessTokenCookie(
  accessToken: string,
  secure: boolean,
  expiresIn: number | null,
): Promise<string> {
  if (
    accessToken.length === 0 ||
    accessToken.length > MAX_ACCESS_TOKEN_LENGTH
  ) {
    throw new FaireOAuthError(
      "FAIRE_OAUTH_INVALID_TOKEN",
      "Faire returned an invalid OAuth access token.",
      502,
    );
  }

  const key = await deriveTokenCookieKey(COOKIE_KEY_CONTEXT);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const plaintext = new TextEncoder().encode(
    JSON.stringify({ v: 1, access_token: accessToken } satisfies EncryptedTokenPayload),
  );
  const ciphertext = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
      additionalData: new TextEncoder().encode(COOKIE_AAD),
    },
    key,
    plaintext,
  );
  const value = `v1.${bytesToBase64Url(iv)}.${bytesToBase64Url(
    new Uint8Array(ciphertext),
  )}`;
  const maxAge =
    expiresIn !== null && Number.isFinite(expiresIn) && expiresIn > 0
      ? Math.min(Math.trunc(expiresIn), 30 * 24 * 60 * 60)
      : undefined;

  return serializeCookie(FAIRE_OAUTH_TOKEN_COOKIE, value, {
    maxAge,
    path: "/",
    secure,
  });
}

export function serializeClearedFaireAccessTokenCookie(secure: boolean): string {
  return serializeCookie(FAIRE_OAUTH_TOKEN_COOKIE, "", {
    maxAge: 0,
    path: "/",
    secure,
  });
}

async function decryptTokenCookieWithContext(
  value: string,
  keyContext: string,
  additionalData: string,
): Promise<string | null> {
  try {
    const [version, encodedIv, encodedCiphertext, extra] = value.split(".");
    if (version !== "v1" || !encodedIv || !encodedCiphertext || extra) {
      return null;
    }

    const iv = base64UrlToBytes(encodedIv);
    if (iv.length !== 12) {
      return null;
    }

    const key = await deriveTokenCookieKey(keyContext);
    const plaintext = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv,
        additionalData: new TextEncoder().encode(additionalData),
      },
      key,
      base64UrlToBytes(encodedCiphertext),
    );
    const payload = JSON.parse(
      new TextDecoder().decode(plaintext),
    ) as Partial<EncryptedTokenPayload>;

    return payload.v === 1 &&
      typeof payload.access_token === "string" &&
      payload.access_token.length > 0 &&
      payload.access_token.length <= MAX_ACCESS_TOKEN_LENGTH
      ? payload.access_token
      : null;
  } catch {
    return null;
  }
}

export async function decryptFaireAccessTokenCookie(
  value: string | undefined,
): Promise<string | null> {
  if (!value || value.length > MAX_COOKIE_VALUE_LENGTH) {
    return null;
  }

  const currentToken = await decryptTokenCookieWithContext(
    value,
    COOKIE_KEY_CONTEXT,
    COOKIE_AAD,
  );
  if (currentToken) {
    return currentToken;
  }

  return decryptTokenCookieWithContext(
    value,
    LEGACY_COOKIE_KEY_CONTEXT,
    LEGACY_COOKIE_AAD,
  );
}

export async function readFaireAccessTokenFromCookieHeader(
  cookieHeader: string | null,
): Promise<string | null> {
  const currentToken = await decryptFaireAccessTokenCookie(
    readCookieValue(cookieHeader, FAIRE_OAUTH_TOKEN_COOKIE),
  );
  if (currentToken) {
    return currentToken;
  }

  return decryptFaireAccessTokenCookie(
    readCookieValue(cookieHeader, LEGACY_FAIRE_OAUTH_TOKEN_COOKIE),
  );
}

export function serializeClearedLegacyFaireAccessTokenCookie(
  secure: boolean,
): string {
  return serializeCookie(LEGACY_FAIRE_OAUTH_TOKEN_COOKIE, "", {
    maxAge: 0,
    path: "/",
    secure,
  });
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TOKEN_REQUEST_TIMEOUT_MS);

  try {
    return await fetch(url, {
      ...init,
      redirect: "manual",
      signal: controller.signal,
    });
  } catch {
    throw new FaireOAuthError(
      "FAIRE_OAUTH_NETWORK_ERROR",
      "The app could not reach Faire's OAuth service.",
      502,
    );
  } finally {
    clearTimeout(timeout);
  }
}

export async function exchangeFaireAuthorizationCode(
  configuration: FaireOAuthConfiguration,
  authorizationCode: string,
): Promise<FaireOAuthToken> {
  const response = await fetchWithTimeout(FAIRE_TOKEN_URL, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      application_token: configuration.applicationId,
      application_secret: configuration.applicationSecret,
      authorization_code: authorizationCode,
      grant_type: "AUTHORIZATION_CODE",
      redirect_url: configuration.redirectUrl,
      scope: [...FAIRE_OAUTH_SCOPES],
    }),
  });

  if (!response.ok) {
    throw new FaireOAuthError(
      "FAIRE_OAUTH_EXCHANGE_FAILED",
      "Faire could not complete the OAuth connection.",
      response.status === 400 || response.status === 401 ? 401 : 502,
    );
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new FaireOAuthError(
      "FAIRE_OAUTH_INVALID_RESPONSE",
      "Faire returned an unreadable OAuth response.",
      502,
    );
  }

  const record =
    data !== null && typeof data === "object" && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : null;
  const accessToken = record?.access_token;
  const expiresInValue = record?.expires_in;
  const expiresIn =
    typeof expiresInValue === "number" && Number.isFinite(expiresInValue)
      ? expiresInValue
      : typeof expiresInValue === "string" && expiresInValue.trim() !== ""
        ? Number(expiresInValue)
        : null;

  if (
    typeof accessToken !== "string" ||
    accessToken.length === 0 ||
    accessToken.length > MAX_ACCESS_TOKEN_LENGTH
  ) {
    throw new FaireOAuthError(
      "FAIRE_OAUTH_INVALID_RESPONSE",
      "Faire returned an OAuth response without a valid access token.",
      502,
    );
  }

  return {
    accessToken,
    expiresIn:
      expiresIn !== null && Number.isFinite(expiresIn) && expiresIn > 0
        ? expiresIn
        : null,
  };
}

export async function revokeFaireAccessToken(
  configuration: FaireOAuthConfiguration,
  accessToken: string,
): Promise<void> {
  const response = await fetchWithTimeout(FAIRE_REVOKE_URL, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      application_token: configuration.applicationId,
      application_secret: configuration.applicationSecret,
      access_token_o_auth: accessToken,
    }),
  });

  if (!response.ok && response.status !== 404) {
    throw new FaireOAuthError(
      "FAIRE_OAUTH_REVOKE_FAILED",
      "Faire could not revoke the OAuth access token.",
      502,
    );
  }
}
