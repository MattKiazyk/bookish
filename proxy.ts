import type { NextRequest, NextResponse as NextResponseType } from "next/server";
import { NextResponse } from "next/server";

import {
  clearedSiteSessionCookieOptions,
  createSiteSessionToken,
  getSiteAuthConfiguration,
  safeSiteReturnTo,
  SITE_SESSION_COOKIE,
  SITE_UNLOCK_API_PATH,
  SITE_UNLOCK_PATH,
  siteSessionCookieOptions,
  verifySiteSessionToken,
  type SiteAuthConfiguration,
} from "@/lib/site-auth";

function isApiPath(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/");
}

function isHtmlNavigation(request: NextRequest): boolean {
  return (
    (request.method === "GET" || request.method === "HEAD") &&
    request.headers.get("accept")?.includes("text/html") === true
  );
}

function usesSecureCookies(request: NextRequest): boolean {
  return request.nextUrl.protocol === "https:";
}

function unlockUrl(request: NextRequest): URL {
  const url = new URL(SITE_UNLOCK_PATH, request.url);
  url.searchParams.set(
    "returnTo",
    `${request.nextUrl.pathname}${request.nextUrl.search}`,
  );
  return url;
}

function preventCaching(response: NextResponseType): NextResponseType {
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

function clearInvalidSession(
  response: NextResponseType,
  request: NextRequest,
): void {
  if (!request.cookies.has(SITE_SESSION_COOKIE)) return;
  response.cookies.set(
    SITE_SESSION_COOKIE,
    "",
    clearedSiteSessionCookieOptions(usesSecureCookies(request)),
  );
}

async function refreshSession(
  response: NextResponseType,
  request: NextRequest,
  configuration: SiteAuthConfiguration,
): Promise<NextResponseType> {
  response.cookies.set(
    SITE_SESSION_COOKIE,
    await createSiteSessionToken(configuration),
    siteSessionCookieOptions(usesSecureCookies(request)),
  );
  return preventCaching(response);
}

function unavailableResponse(request: NextRequest): NextResponseType {
  if (isApiPath(request.nextUrl.pathname) && !isHtmlNavigation(request)) {
    return NextResponse.json(
      { error: "Site access is not configured." },
      {
        headers: { "Cache-Control": "no-store" },
        status: 503,
      },
    );
  }

  return preventCaching(NextResponse.redirect(unlockUrl(request)));
}

function authenticationRequiredResponse(request: NextRequest): NextResponseType {
  if (isApiPath(request.nextUrl.pathname) && !isHtmlNavigation(request)) {
    const response = NextResponse.json(
      { error: "Authentication required." },
      {
        headers: { "Cache-Control": "no-store" },
        status: 401,
      },
    );
    clearInvalidSession(response, request);
    return response;
  }

  const response = preventCaching(NextResponse.redirect(unlockUrl(request)));
  clearInvalidSession(response, request);
  return response;
}

export async function proxy(request: NextRequest): Promise<NextResponseType> {
  const pathname = request.nextUrl.pathname;

  if (pathname === SITE_UNLOCK_API_PATH) {
    return NextResponse.next();
  }

  let configuration: SiteAuthConfiguration;
  try {
    configuration = getSiteAuthConfiguration();
  } catch {
    if (pathname === SITE_UNLOCK_PATH) return NextResponse.next();
    return unavailableResponse(request);
  }

  const sessionValue = request.cookies.get(SITE_SESSION_COOKIE)?.value;
  const sessionIsValid = await verifySiteSessionToken(
    sessionValue,
    configuration,
  );

  if (pathname === SITE_UNLOCK_PATH) {
    if (!sessionIsValid) {
      const response = preventCaching(NextResponse.next());
      clearInvalidSession(response, request);
      return response;
    }

    const returnTo = safeSiteReturnTo(
      request.nextUrl.searchParams.get("returnTo"),
    );
    return refreshSession(
      NextResponse.redirect(new URL(returnTo, request.url)),
      request,
      configuration,
    );
  }

  if (!sessionIsValid) return authenticationRequiredResponse(request);

  return refreshSession(NextResponse.next(), request, configuration);
}

export const config = {
  matcher: "/((?!_next/).*)",
};
