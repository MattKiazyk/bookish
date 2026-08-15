import {
  FaireImportError,
  fetchFaireProducts,
} from "@/lib/faire/client";
import { readFaireAccessTokenFromCookieHeader } from "@/lib/faire/oauth";
import {
  isAllowedMutationOrigin,
  PRODUCT_META_NO_STORE_HEADERS,
  productMetadataErrorResponse,
} from "@/lib/product-meta/http";

export async function POST(request: Request): Promise<Response> {
  if (!isAllowedMutationOrigin(request)) {
    return Response.json(
      {
        error: "The Faire product refresh must come from this app.",
        code: "INVALID_PRODUCT_SYNC_ORIGIN",
      },
      { status: 403, headers: PRODUCT_META_NO_STORE_HEADERS },
    );
  }

  try {
    const oauthAccessToken = await readFaireAccessTokenFromCookieHeader(
      request.headers.get("Cookie"),
    );
    const feed = await fetchFaireProducts(oauthAccessToken);
    const { syncFaireProductSources } = await import("@/lib/product-meta/store");
    const products = await syncFaireProductSources(feed.products);

    return Response.json(
      {
        products,
        synced: feed.products.length,
        pageCount: feed.pageCount,
        syncedAt: feed.loadedAt,
      },
      { status: 200, headers: PRODUCT_META_NO_STORE_HEADERS },
    );
  } catch (error) {
    if (error instanceof FaireImportError) {
      return Response.json(
        { error: error.message, code: error.code },
        {
          status: error.status,
          headers: PRODUCT_META_NO_STORE_HEADERS,
        },
      );
    }

    return productMetadataErrorResponse(error);
  }
}
