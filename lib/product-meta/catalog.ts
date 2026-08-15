import {
  FaireImportError,
  fetchFaireProducts,
  verifyFaireAuthorization,
} from "@/lib/faire/client";
import { readFaireAccessTokenFromCookieHeader } from "@/lib/faire/oauth";
import {
  PRODUCT_META_NO_STORE_HEADERS,
  ProductMetadataHttpError,
} from "@/lib/product-meta/http";
import type {
  ProductColorOption,
  ProductMetadata,
} from "@/lib/product-meta/types";
import type {
  FaireProductsResponse,
  FaireProductSource,
} from "@/lib/faire/types";

interface CurrentFaireProductCatalog {
  colors: ProductColorOption[];
  feed: FaireProductsResponse;
  products: ProductMetadata[];
}

interface LoadCurrentFaireProductCatalogOptions {
  requiredProductId?: string;
}

/**
 * Loads the current catalog from Faire before touching the metadata database.
 * The store enriches and persists matching products, but Faire exclusively
 * controls catalog membership and all Faire-owned product fields.
 */
export async function loadCurrentFaireProductCatalog(
  request: Request,
  options: LoadCurrentFaireProductCatalogOptions = {},
): Promise<CurrentFaireProductCatalog> {
  const feed = await loadCurrentFaireProductFeed(request);

  if (
    options.requiredProductId &&
    !feed.products.some(
      (product) => product.productId === options.requiredProductId,
    )
  ) {
    throw new ProductMetadataHttpError(
      "PRODUCT_NOT_IN_FAIRE_CATALOG",
      "That product is not in the current Faire catalog.",
      404,
    );
  }

  // Keep this import after the Faire request. A failed or unauthorized Faire
  // request must never fall back to database-backed product data.
  const { listProductColors, syncFaireProductSources } = await import(
    "@/lib/product-meta/store"
  );
  const [products, colors] = await Promise.all([
    syncFaireProductSources(feed.products),
    listProductColors(),
  ]);

  return { colors, feed, products };
}

/**
 * Verifies the request's Faire authorization by loading the current feed.
 * Call this before importing or querying any protected database store.
 */
export async function loadCurrentFaireProductFeed(
  request: Request,
): Promise<FaireProductsResponse> {
  const oauthAccessToken = await readFaireAccessTokenFromCookieHeader(
    request.headers.get("Cookie"),
  );
  return fetchFaireProducts(oauthAccessToken);
}

export async function verifyFaireRequestAuthorization(
  request: Request,
): Promise<void> {
  const oauthAccessToken = await readFaireAccessTokenFromCookieHeader(
    request.headers.get("Cookie"),
  );
  await verifyFaireAuthorization(oauthAccessToken);
}

export function findFaireProductSource(
  catalog: CurrentFaireProductCatalog,
  productId: string,
): FaireProductSource | null {
  return (
    catalog.feed.products.find((product) => product.productId === productId) ??
    null
  );
}

export function faireCatalogErrorResponse(error: unknown): Response | null {
  if (!(error instanceof FaireImportError)) {
    return null;
  }

  return Response.json(
    { error: error.message, code: error.code },
    {
      status: error.status,
      headers: PRODUCT_META_NO_STORE_HEADERS,
    },
  );
}
