import {
  exchangeFaireAuthorizationCode,
  faireOAuthStatesMatch,
  FAIRE_OAUTH_STATE_COOKIE,
  getFaireOAuthConfiguration,
  readCookieValue,
  serializeClearedFaireOAuthStateCookie,
  serializeClearedLegacyFaireAccessTokenCookie,
  serializeFaireAccessTokenCookie,
} from "@/lib/faire/oauth";

const MAX_AUTHORIZATION_CODE_LENGTH = 4_096;
const AUTHORIZATION_CODE_PARAMETERS = [
  "authorization_code",
  "authorizationCode",
  "code",
] as const;

function readAuthorizationCode(searchParams: URLSearchParams): string | null {
  const values = AUTHORIZATION_CODE_PARAMETERS.flatMap((name) =>
    searchParams.getAll(name),
  ).filter((value) => value.length > 0);

  if (values.length !== 1) {
    return null;
  }

  const [authorizationCode] = values;
  return authorizationCode.length <= MAX_AUTHORIZATION_CODE_LENGTH
    ? authorizationCode
    : null;
}

function isSecureRequest(url: URL): boolean {
  return url.protocol === "https:";
}

function redirectHome(
  requestUrl: URL,
  outcome: "connected" | "error",
  errorCode?: string,
  cookies: string[] = [],
): Response {
  const location = new URL("/", requestUrl);
  location.searchParams.set("faire", outcome);
  if (errorCode) {
    location.searchParams.set("faire_error", errorCode);
  }
  location.hash = "orders";

  const headers = new Headers({
    "Cache-Control": "no-store",
    Pragma: "no-cache",
    Location: location.toString(),
  });
  for (const cookie of cookies) {
    headers.append("Set-Cookie", cookie);
  }

  return new Response(null, { status: 303, headers });
}

export async function GET(request: Request): Promise<Response> {
  const requestUrl = new URL(request.url);
  let secureCookies = isSecureRequest(requestUrl);
  const clearState = () =>
    serializeClearedFaireOAuthStateCookie(secureCookies);

  try {
    const configuration = getFaireOAuthConfiguration(request.url);
    secureCookies = configuration.secureCookies;

    const returnedState = requestUrl.searchParams.get("state");
    const expectedState = readCookieValue(
      request.headers.get("Cookie"),
      FAIRE_OAUTH_STATE_COOKIE,
    );

    if (!faireOAuthStatesMatch(expectedState, returnedState)) {
      return redirectHome(requestUrl, "error", "invalid_state", [clearState()]);
    }
    if (requestUrl.searchParams.has("error")) {
      return redirectHome(requestUrl, "error", "access_denied", [clearState()]);
    }

    const authorizationCode = readAuthorizationCode(requestUrl.searchParams);
    if (!authorizationCode) {
      return redirectHome(requestUrl, "error", "missing_code", [clearState()]);
    }

    const token = await exchangeFaireAuthorizationCode(
      configuration,
      authorizationCode,
    );
    const tokenCookie = await serializeFaireAccessTokenCookie(
      token.accessToken,
      configuration.secureCookies,
      token.expiresIn,
    );

    return redirectHome(requestUrl, "connected", undefined, [
      clearState(),
      serializeClearedLegacyFaireAccessTokenCookie(
        configuration.secureCookies,
      ),
      tokenCookie,
    ]);
  } catch {
    return redirectHome(requestUrl, "error", "connection_failed", [clearState()]);
  }
}
