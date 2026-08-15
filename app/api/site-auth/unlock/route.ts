import { NextResponse } from "next/server";

import {
  createSiteSessionToken,
  getSiteAuthConfiguration,
  safeSiteReturnTo,
  SITE_SESSION_COOKIE,
  SITE_UNLOCK_PATH,
  sitePasswordsMatch,
  siteSessionCookieOptions,
} from "@/lib/site-auth";

const MAX_UNLOCK_BODY_BYTES = 4_096;

function invalidPasswordResponse(request: Request, returnTo: string): NextResponse {
  const url = new URL(SITE_UNLOCK_PATH, request.url);
  url.searchParams.set("error", "invalid-password");
  url.searchParams.set("returnTo", returnTo);
  const response = NextResponse.redirect(url, 303);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

async function readLimitedRequestBody(request: Request): Promise<string | null> {
  const rawLength = request.headers.get("content-length");
  if (rawLength) {
    const contentLength = Number(rawLength);
    if (!Number.isSafeInteger(contentLength) || contentLength > MAX_UNLOCK_BODY_BYTES) {
      return null;
    }
  }

  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > MAX_UNLOCK_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }

  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(body);
  } catch {
    return null;
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  let configuration;
  try {
    configuration = getSiteAuthConfiguration();
  } catch {
    return NextResponse.json(
      { error: "Site access is not configured." },
      {
        headers: { "Cache-Control": "no-store" },
        status: 503,
      },
    );
  }

  const contentType = request.headers.get("content-type")?.split(";", 1)[0];
  if (contentType?.trim().toLowerCase() !== "application/x-www-form-urlencoded") {
    return invalidPasswordResponse(request, "/");
  }

  const body = await readLimitedRequestBody(request);
  if (body === null) return invalidPasswordResponse(request, "/");
  const formData = new URLSearchParams(body);
  const rawPassword = formData.get("password");
  const rawReturnTo = formData.get("returnTo");
  const returnTo = safeSiteReturnTo(
    rawReturnTo,
  );
  if (
    rawPassword === null ||
    !(await sitePasswordsMatch(rawPassword, configuration.password))
  ) {
    return invalidPasswordResponse(request, returnTo);
  }

  const response = NextResponse.redirect(new URL(returnTo, request.url), 303);
  response.cookies.set(
    SITE_SESSION_COOKIE,
    await createSiteSessionToken(configuration),
    siteSessionCookieOptions(new URL(request.url).protocol === "https:"),
  );
  response.headers.set("Cache-Control", "no-store");
  return response;
}
