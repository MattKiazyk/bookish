import {
  FaireImportError,
  fetchFaireProducts,
} from "@/lib/faire/client";
import { readFaireAccessTokenFromCookieHeader } from "@/lib/faire/oauth";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
};

export async function GET(request: Request): Promise<Response> {
  try {
    const oauthAccessToken = await readFaireAccessTokenFromCookieHeader(
      request.headers.get("Cookie"),
    );
    const result = await fetchFaireProducts(oauthAccessToken);

    return Response.json(result, {
      status: 200,
      headers: NO_STORE_HEADERS,
    });
  } catch (error) {
    if (error instanceof FaireImportError) {
      return Response.json(
        { error: error.message, code: error.code },
        { status: error.status, headers: NO_STORE_HEADERS },
      );
    }

    return Response.json(
      {
        error: "The Faire product feed could not be loaded. Try again.",
        code: "PRODUCT_FEED_FAILED",
      },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
