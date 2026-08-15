const TOKEN_VERSION = "v1";
const TOKEN_CONTEXT = "bookishbirdco:site-session:v1";
const MAX_PASSWORD_LENGTH = 1_024;
const MIN_SESSION_SECRET_LENGTH = 32;

export const SITE_SESSION_COOKIE = "bookishbirdco_site_session";
export const SITE_SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
export const SITE_UNLOCK_PATH = "/unlock";
export const SITE_UNLOCK_API_PATH = "/api/site-auth/unlock";

export interface SiteAuthConfiguration {
  password: string;
  sessionSecret: string;
}

export class SiteAuthConfigurationError extends Error {
  constructor() {
    super("Site access is not configured.");
    this.name = "SiteAuthConfigurationError";
  }
}

function requiredEnvironmentValue(name: "SITE_PASSWORD" | "SITE_SESSION_SECRET"): string {
  const value = process.env[name]?.trim();
  if (!value) throw new SiteAuthConfigurationError();
  return value;
}

export function getSiteAuthConfiguration(): SiteAuthConfiguration {
  const password = requiredEnvironmentValue("SITE_PASSWORD");
  const sessionSecret = requiredEnvironmentValue("SITE_SESSION_SECRET");
  if (
    sessionSecret.length < MIN_SESSION_SECRET_LENGTH ||
    sessionSecret === password
  ) {
    throw new SiteAuthConfigurationError();
  }

  return { password, sessionSecret };
}

export function siteAuthIsConfigured(): boolean {
  try {
    getSiteAuthConfiguration();
    return true;
  } catch {
    return false;
  }
}

export function safeSiteReturnTo(value: string | null | undefined): string {
  if (!value?.startsWith("/") || value.startsWith("//")) return "/";

  try {
    const url = new URL(value, "https://bookishbirdco.local");
    if (url.origin !== "https://bookishbirdco.local") return "/";
    if (
      url.pathname === SITE_UNLOCK_PATH ||
      url.pathname === SITE_UNLOCK_API_PATH ||
      url.pathname.startsWith(`${SITE_UNLOCK_API_PATH}/`)
    ) {
      return "/";
    }

    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return "/";
  }
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);

  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

async function sha256(value: string): Promise<Uint8Array<ArrayBuffer>> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return new Uint8Array(digest);
}

function bytesMatch(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;

  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left[index] ^ right[index];
  }
  return difference === 0;
}

export async function sitePasswordsMatch(
  candidate: string,
  configuredPassword: string,
): Promise<boolean> {
  if (candidate.length === 0 || candidate.length > MAX_PASSWORD_LENGTH) {
    return false;
  }

  const [candidateDigest, configuredDigest] = await Promise.all([
    sha256(candidate),
    sha256(configuredPassword),
  ]);
  return bytesMatch(candidateDigest, configuredDigest);
}

async function sessionSignature(
  payload: string,
  configuration: SiteAuthConfiguration,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(configuration.sessionSecret),
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"],
  );
  const message = new TextEncoder().encode(
    `${TOKEN_CONTEXT}\u0000${payload}\u0000${configuration.password}`,
  );
  const signature = await crypto.subtle.sign("HMAC", key, message);
  return bytesToBase64Url(new Uint8Array(signature));
}

export async function createSiteSessionToken(
  configuration: SiteAuthConfiguration,
  now = Date.now(),
): Promise<string> {
  const expiresAt =
    Math.floor(now / 1_000) + SITE_SESSION_MAX_AGE_SECONDS;
  const payload = `${TOKEN_VERSION}.${expiresAt}`;
  return `${payload}.${await sessionSignature(payload, configuration)}`;
}

export async function verifySiteSessionToken(
  value: string | undefined,
  configuration: SiteAuthConfiguration,
  now = Date.now(),
): Promise<boolean> {
  if (!value || value.length > 256) return false;

  const parts = value.split(".");
  if (parts.length !== 3) return false;
  const [version, rawExpiresAt, actualSignature] = parts;
  if (version !== TOKEN_VERSION || !/^\d{1,12}$/.test(rawExpiresAt)) {
    return false;
  }

  const expiresAt = Number(rawExpiresAt);
  const nowSeconds = Math.floor(now / 1_000);
  if (
    !Number.isSafeInteger(expiresAt) ||
    expiresAt <= nowSeconds ||
    expiresAt > nowSeconds + SITE_SESSION_MAX_AGE_SECONDS + 60
  ) {
    return false;
  }

  const payload = `${version}.${rawExpiresAt}`;
  const expectedSignature = await sessionSignature(payload, configuration);
  return bytesMatch(
    new TextEncoder().encode(actualSignature),
    new TextEncoder().encode(expectedSignature),
  );
}

export function siteSessionCookieOptions(secure: boolean) {
  return {
    httpOnly: true,
    maxAge: SITE_SESSION_MAX_AGE_SECONDS,
    path: "/",
    sameSite: "lax" as const,
    secure,
  };
}

export function clearedSiteSessionCookieOptions(secure: boolean) {
  return {
    ...siteSessionCookieOptions(secure),
    maxAge: 0,
  };
}
