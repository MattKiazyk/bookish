import {
  getFaireOAuthConfiguration,
  readFaireAccessTokenFromCookieHeader,
  revokeFaireAccessToken,
  serializeClearedFaireAccessTokenCookie,
  serializeClearedLegacyFaireAccessTokenCookie,
  serializeClearedFaireOAuthStateCookie,
} from "@/lib/faire/oauth";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
  Pragma: "no-cache",
};

function isSameOriginRequest(request: Request, requestUrl: URL): boolean {
  const origin = request.headers.get("Origin");
  if (origin) {
    return origin === requestUrl.origin;
  }

  const referer = request.headers.get("Referer");
  if (!referer) {
    return false;
  }

  try {
    return new URL(referer).origin === requestUrl.origin;
  } catch {
    return false;
  }
}

export async function POST(request: Request): Promise<Response> {
  const requestUrl = new URL(request.url);
  if (!isSameOriginRequest(request, requestUrl)) {
    return Response.json(
      {
        error: "The disconnect request must come from this app.",
        code: "INVALID_DISCONNECT_ORIGIN",
      },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  const accessToken = await readFaireAccessTokenFromCookieHeader(
    request.headers.get("Cookie"),
  );
  let secureCookies = requestUrl.protocol === "https:";

  if (accessToken) {
    try {
      const configuration = getFaireOAuthConfiguration(request.url);
      secureCookies = configuration.secureCookies;
      await revokeFaireAccessToken(configuration, accessToken);
    } catch {
      // Local disconnection still succeeds if Faire cannot be reached to revoke.
    }
  }

  const location = new URL("/", requestUrl);
  location.searchParams.set("faire", "disconnected");
  location.hash = "orders";
  const headers = new Headers({
    ...NO_STORE_HEADERS,
    Location: location.toString(),
  });
  headers.append(
    "Set-Cookie",
    serializeClearedFaireAccessTokenCookie(secureCookies),
  );
  headers.append(
    "Set-Cookie",
    serializeClearedLegacyFaireAccessTokenCookie(secureCookies),
  );
  headers.append(
    "Set-Cookie",
    serializeClearedFaireOAuthStateCookie(secureCookies),
  );

  return new Response(null, { status: 303, headers });
}
