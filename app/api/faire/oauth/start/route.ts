import {
  buildFaireAuthorizationUrl,
  createFaireOAuthState,
  FaireOAuthError,
  getFaireOAuthConfiguration,
  serializeFaireOAuthStateCookie,
} from "@/lib/faire/oauth";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
  Pragma: "no-cache",
};

export async function GET(request: Request): Promise<Response> {
  try {
    const configuration = getFaireOAuthConfiguration(request.url);
    const state = createFaireOAuthState();
    const headers = new Headers(NO_STORE_HEADERS);
    headers.set("Location", buildFaireAuthorizationUrl(configuration, state));
    headers.append(
      "Set-Cookie",
      serializeFaireOAuthStateCookie(state, configuration.secureCookies),
    );

    return new Response(null, { status: 302, headers });
  } catch (error) {
    if (error instanceof FaireOAuthError) {
      return Response.json(
        { error: error.message, code: error.code },
        { status: error.status, headers: NO_STORE_HEADERS },
      );
    }

    return Response.json(
      {
        error: "The Faire connection could not be started.",
        code: "FAIRE_OAUTH_START_FAILED",
      },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
