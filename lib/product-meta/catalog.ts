import {
  FaireImportError,
  fetchFaireProducts,
  fetchFaireProductsWithApiToken,
  fetchFaireProductsWithOAuth,
  verifyFaireApiTokenAuthorization,
  verifyFaireAuthorization,
  verifyFaireOAuthAuthorization,
} from "@/lib/faire/client";
import {
  hasFaireAccessTokenCookie,
  readFaireAccessTokenFromCookieHeader,
} from "@/lib/faire/oauth";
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

export interface CurrentFaireProductCatalog {
  colors: ProductColorOption[];
  feed: FaireProductsResponse;
  products: ProductMetadata[];
}

export interface LoadCurrentFaireProductCatalogOptions {
  requiredProductId?: string;
}

function isLoopbackRequest(request: Request): boolean {
  try {
    const hostname = new URL(request.url).hostname.toLowerCase();
    return (
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "[::1]" ||
      hostname === "::1"
    );
  } catch {
    return false;
  }
}

function hasDevelopmentManualOrderApiAccess(request: Request): boolean {
  if (process.env.NODE_ENV !== "development" || !isLoopbackRequest(request)) {
    return false;
  }
  return Boolean(process.env.FAIRE_ACCESS_TOKEN?.trim());
}

async function withManualOrderAuthorization<T>(
  request: Request,
  oauthOperation: (accessToken: string | null) => Promise<T>,
  developmentApiOperation: () => Promise<T>,
): Promise<T> {
  const cookieHeader = request.headers.get("Cookie");
  if (hasFaireAccessTokenCookie(cookieHeader)) {
    const cookieAccessToken = await readFaireAccessTokenFromCookieHeader(
      cookieHeader,
    );
    return oauthOperation(cookieAccessToken);
  }

  if (hasDevelopmentManualOrderApiAccess(request)) {
    return developmentApiOperation();
  }

  return oauthOperation(null);
}

async function enrichCurrentFaireProductCatalog(
  feed: FaireProductsResponse,
  options: LoadCurrentFaireProductCatalogOptions,
): Promise<CurrentFaireProductCatalog> {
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
 * Loads the current catalog from Faire before touching the metadata database.
 * The store enriches and persists matching products, but Faire exclusively
 * controls catalog membership and all Faire-owned product fields.
 */
export async function loadCurrentFaireProductCatalog(
  request: Request,
  options: LoadCurrentFaireProductCatalogOptions = {},
): Promise<CurrentFaireProductCatalog> {
  const feed = await loadCurrentFaireProductFeed(request);
  return enrichCurrentFaireProductCatalog(feed, options);
}

/**
 * Loads and persists the current Faire catalog using the encrypted OAuth
 * cookie on this request. Local loopback development may use the configured
 * Faire API token when no OAuth cookie is present. Production and test remain
 * cookie-only.
 */
export async function loadCurrentFaireOAuthProductCatalog(
  request: Request,
  options: LoadCurrentFaireProductCatalogOptions = {},
): Promise<CurrentFaireProductCatalog> {
  const feed = await loadCurrentFaireOAuthProductFeed(request);
  return enrichCurrentFaireProductCatalog(feed, options);
}

export async function loadCurrentFaireOAuthProductFeed(
  request: Request,
): Promise<FaireProductsResponse> {
  return withManualOrderAuthorization(
    request,
    (accessToken) => fetchFaireProductsWithOAuth(accessToken),
    () => fetchFaireProductsWithApiToken(),
  );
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

/**
 * Verifies manual-order authorization with Faire. Local loopback development
 * may use FAIRE_ACCESS_TOKEN only when no OAuth cookie is present. Production
 * and test remain cookie-only.
 */
export async function verifyFaireOAuthRequestAuthorization(
  request: Request,
): Promise<void> {
  await withManualOrderAuthorization(
    request,
    (accessToken) => verifyFaireOAuthAuthorization(accessToken),
    () => verifyFaireApiTokenAuthorization(),
  );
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
