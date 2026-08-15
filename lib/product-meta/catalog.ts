import {
  FaireImportError,
  fetchFaireProducts,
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
  const oauthAccessToken = await readFaireAccessTokenFromCookieHeader(
    request.headers.get("Cookie"),
  );
  const feed = await fetchFaireProducts(oauthAccessToken);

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
