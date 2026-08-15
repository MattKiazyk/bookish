import {
  latestOrderWatermark,
  normalizeFaireOrder,
  normalizeFaireProduct,
  parseFaireOrdersPage,
  parseFaireProductsPage,
} from "./normalize";
import type {
  FaireProductsResponse,
  FaireProductSource,
  ImportOrdersResponse,
  ImportedOrder,
} from "./types";

const DEFAULT_FAIRE_API_BASE_URL = "https://www.faire.com/external-api/v2";
const DEFAULT_MAX_PAGES = 100;
const HARD_MAX_PAGES = 500;
const MAX_RETRIES = 2;
const BASE_RETRY_DELAY_MS = 200;
const MAX_RETRY_DELAY_MS = 2_000;
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_ACCESS_TOKEN_LENGTH = 4_096;
const RETRYABLE_STATUSES = new Set([429, 500, 503]);

interface FaireConfiguration {
  baseUrl: string;
  authenticationHeaders: Record<string, string>;
  maxPages: number;
}

type FaireAuthenticationMode = "api_token" | "configured" | "oauth_cookie";

let importInProgress = false;

export class FaireImportError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = "FaireImportError";
    this.code = code;
    this.status = status;
  }
}

function requireEnvironmentValue(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new FaireImportError(
      "FAIRE_NOT_CONFIGURED",
      `Faire is not configured. Add ${name} to the server environment and restart the app.`,
      503,
    );
  }

  return value;
}

function encodeBase64Utf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary);
}

function readOptionalApiAccessToken(): string | null {
  const accessToken = process.env.FAIRE_ACCESS_TOKEN?.trim();
  if (!accessToken) {
    return null;
  }

  if (
    accessToken.length > MAX_ACCESS_TOKEN_LENGTH ||
    accessToken.includes("\r") ||
    accessToken.includes("\n")
  ) {
    throw new FaireImportError(
      "FAIRE_INVALID_ACCESS_TOKEN",
      "FAIRE_ACCESS_TOKEN is not a valid Faire API token.",
      503,
    );
  }

  return accessToken;
}

function readFaireConfiguration(
  oauthAccessTokenOverride: string | null,
  resource: "orders" | "products" = "orders",
  authenticationMode: FaireAuthenticationMode = "configured",
): FaireConfiguration {
  let authenticationHeaders: Record<string, string>;

  if (authenticationMode === "oauth_cookie") {
    const oauthAccessToken = oauthAccessTokenOverride?.trim();
    if (
      !oauthAccessToken ||
      oauthAccessToken.length > MAX_ACCESS_TOKEN_LENGTH ||
      oauthAccessToken.includes("\r") ||
      oauthAccessToken.includes("\n")
    ) {
      throw new FaireImportError(
        "FAIRE_OAUTH_REQUIRED",
        "Connect Faire with OAuth before accessing manual orders.",
        401,
      );
    }

    const applicationId = requireEnvironmentValue("FAIRE_APPLICATION_ID");
    const applicationSecret = requireEnvironmentValue(
      "FAIRE_APPLICATION_SECRET",
    );
    authenticationHeaders = {
      "X-FAIRE-OAUTH-ACCESS-TOKEN": oauthAccessToken,
      "X-FAIRE-APP-CREDENTIALS": encodeBase64Utf8(
        `${applicationId}:${applicationSecret}`,
      ),
    };
  } else if (authenticationMode === "api_token") {
    const apiAccessToken = readOptionalApiAccessToken();
    if (!apiAccessToken) {
      throw new FaireImportError(
        "FAIRE_NOT_CONNECTED",
        "Add a Faire API token before accessing manual orders in local development.",
        401,
      );
    }
    authenticationHeaders = {
      "X-FAIRE-ACCESS-TOKEN": apiAccessToken,
    };
  } else {
    const apiAccessToken = readOptionalApiAccessToken();
    if (apiAccessToken) {
      authenticationHeaders = {
        "X-FAIRE-ACCESS-TOKEN": apiAccessToken,
      };
    } else {
      const oauthAccessToken =
        oauthAccessTokenOverride?.trim() ||
        process.env.FAIRE_OAUTH_ACCESS_TOKEN?.trim();
      if (!oauthAccessToken) {
        throw new FaireImportError(
          "FAIRE_NOT_CONNECTED",
          resource === "orders"
            ? "Add a Faire API token or connect Faire before importing orders."
            : "Add a Faire API token or connect Faire before loading products.",
          401,
        );
      }

      const applicationId = requireEnvironmentValue("FAIRE_APPLICATION_ID");
      const applicationSecret = requireEnvironmentValue(
        "FAIRE_APPLICATION_SECRET",
      );
      authenticationHeaders = {
        "X-FAIRE-OAUTH-ACCESS-TOKEN": oauthAccessToken,
        "X-FAIRE-APP-CREDENTIALS": encodeBase64Utf8(
          `${applicationId}:${applicationSecret}`,
        ),
      };
    }
  }

  const configuredBaseUrl =
    process.env.FAIRE_API_BASE_URL?.trim() || DEFAULT_FAIRE_API_BASE_URL;
  const configuredMaxPages = process.env.FAIRE_IMPORT_MAX_PAGES?.trim();

  let maxPages = DEFAULT_MAX_PAGES;
  if (configuredMaxPages) {
    if (!/^[1-9]\d*$/.test(configuredMaxPages)) {
      throw new FaireImportError(
        "FAIRE_INVALID_MAX_PAGES",
        "FAIRE_IMPORT_MAX_PAGES must be a positive integer.",
        503,
      );
    }

    maxPages = Number(configuredMaxPages);
    if (!Number.isSafeInteger(maxPages) || maxPages > HARD_MAX_PAGES) {
      throw new FaireImportError(
        "FAIRE_INVALID_MAX_PAGES",
        `FAIRE_IMPORT_MAX_PAGES cannot be greater than ${HARD_MAX_PAGES}.`,
        503,
      );
    }
  }

  let baseUrl: URL;
  try {
    baseUrl = new URL(configuredBaseUrl);
  } catch {
    throw new FaireImportError(
      "FAIRE_INVALID_BASE_URL",
      "FAIRE_API_BASE_URL must be a valid absolute HTTP or HTTPS URL.",
      503,
    );
  }

  if (baseUrl.protocol !== "https:" && baseUrl.protocol !== "http:") {
    throw new FaireImportError(
      "FAIRE_INVALID_BASE_URL",
      "FAIRE_API_BASE_URL must use HTTP or HTTPS.",
      503,
    );
  }

  return {
    baseUrl: baseUrl.toString().replace(/\/+$/, ""),
    authenticationHeaders,
    maxPages,
  };
}

function retryDelayMs(response: Response, retryIndex: number): number {
  const retryAfter = response.headers.get("Retry-After")?.trim();
  let requestedDelay: number | null = null;

  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) {
      requestedDelay = seconds * 1_000;
    } else {
      const retryAt = Date.parse(retryAfter);
      if (Number.isFinite(retryAt)) {
        requestedDelay = Math.max(0, retryAt - Date.now());
      }
    }
  }

  const fallbackDelay = BASE_RETRY_DELAY_MS * 2 ** retryIndex;
  return Math.min(requestedDelay ?? fallbackDelay, MAX_RETRY_DELAY_MS);
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function upstreamStatusError(
  status: number,
  resource: "orders" | "products" = "orders",
): FaireImportError {
  const isProductRequest = resource === "products";

  switch (status) {
    case 400:
    case 422:
      return new FaireImportError(
        "FAIRE_REQUEST_REJECTED",
        isProductRequest
          ? "Faire rejected the product request. Check the API base URL."
          : "Faire rejected the order import request. Check the import timestamp and API base URL.",
        400,
      );
    case 401:
      return new FaireImportError(
        "FAIRE_AUTHENTICATION_FAILED",
        "Faire rejected the configured credentials. Check the Faire API token or OAuth credentials.",
        401,
      );
    case 403:
      return new FaireImportError(
        "FAIRE_ACCESS_DENIED",
        `Faire accepted the credentials but they do not have permission to read ${resource}.`,
        403,
      );
    case 404:
      return new FaireImportError(
        "FAIRE_ENDPOINT_NOT_FOUND",
        `The Faire ${resource} endpoint was not found. Check FAIRE_API_BASE_URL.`,
        502,
      );
    case 429:
      return new FaireImportError(
        "FAIRE_RATE_LIMITED",
        isProductRequest
          ? "Faire is rate limiting product requests. Wait a moment and try again."
          : "Faire is rate limiting order imports. Wait a moment and try again.",
        429,
      );
    case 500:
    case 503:
      return new FaireImportError(
        "FAIRE_UNAVAILABLE",
        isProductRequest
          ? "Faire is temporarily unavailable. Try loading products again shortly."
          : "Faire is temporarily unavailable. Try importing again shortly.",
        503,
      );
    default:
      return new FaireImportError(
        "FAIRE_UPSTREAM_ERROR",
        isProductRequest
          ? "Faire could not complete the product request. Try again shortly."
          : "Faire could not complete the order import request. Try again shortly.",
        502,
      );
  }
}

async function fetchFairePage(
  url: URL,
  configuration: FaireConfiguration,
  resource: "orders" | "products" = "orders",
): Promise<Response> {
  for (let retryIndex = 0; ; retryIndex += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let response: Response;

    try {
      response = await fetch(url, {
        method: "GET",
        headers: {
          Accept: "application/json",
          ...configuration.authenticationHeaders,
        },
        cache: "no-store",
        signal: controller.signal,
      });
    } catch {
      throw new FaireImportError(
        "FAIRE_NETWORK_ERROR",
        "The app could not reach Faire. Check your connection and try again.",
        502,
      );
    } finally {
      clearTimeout(timeout);
    }

    if (response.ok) {
      return response;
    }

    if (
      RETRYABLE_STATUSES.has(response.status) &&
      retryIndex < MAX_RETRIES
    ) {
      await sleep(retryDelayMs(response, retryIndex));
      continue;
    }

    throw upstreamStatusError(response.status, resource);
  }
}

async function readPagePayload(
  response: Response,
  resource: "orders" | "products" = "orders",
): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new FaireImportError(
      "FAIRE_INVALID_RESPONSE",
      `Faire returned an unreadable ${resource} response. Try again shortly.`,
      502,
    );
  }
}

async function runFaireOrderImport(
  updatedAtMin: string | null,
  oauthAccessTokenOverride: string | null,
): Promise<ImportOrdersResponse> {
  const configuration = readFaireConfiguration(oauthAccessTokenOverride);
  const ordersById = new Map<string, ImportedOrder>();
  const requestedCursors = new Set<string>();
  let cursor: string | null = null;
  let pageCount = 0;

  for (;;) {
    if (cursor) {
      if (requestedCursors.has(cursor)) {
        throw new FaireImportError(
          "FAIRE_REPEATED_CURSOR",
          "Faire repeated a pagination cursor, so the import stopped before looping.",
          502,
        );
      }
      requestedCursors.add(cursor);
    }

    const url = new URL(`${configuration.baseUrl}/orders`);
    url.searchParams.set("sort_by", "UPDATED_AT");
    if (updatedAtMin) {
      url.searchParams.set("updated_at_min", updatedAtMin);
    }
    if (cursor) {
      url.searchParams.set("cursor", cursor);
    }

    const response = await fetchFairePage(url, configuration);
    const payload = await readPagePayload(response);
    let page: ReturnType<typeof parseFaireOrdersPage>;
    try {
      page = parseFaireOrdersPage(payload);
    } catch {
      throw new FaireImportError(
        "FAIRE_INVALID_RESPONSE",
        "Faire returned an unexpected orders response. Try again shortly.",
        502,
      );
    }

    pageCount += 1;
    for (const rawOrder of page.orders) {
      const order = normalizeFaireOrder(rawOrder);
      if (order) {
        ordersById.set(order.id, order);
      }
    }

    if (!page.nextCursor) {
      break;
    }

    if (requestedCursors.has(page.nextCursor)) {
      throw new FaireImportError(
        "FAIRE_REPEATED_CURSOR",
        "Faire repeated a pagination cursor, so the import stopped before looping.",
        502,
      );
    }

    if (pageCount >= configuration.maxPages) {
      throw new FaireImportError(
        "FAIRE_PAGE_LIMIT_REACHED",
        `The import reached its ${configuration.maxPages}-page safety limit. Import a smaller update window and try again.`,
        502,
      );
    }

    cursor = page.nextCursor;
  }

  const orders = Array.from(ordersById.values());

  return {
    orders,
    pageCount,
    importedAt: new Date().toISOString(),
    watermark: latestOrderWatermark(orders),
  };
}

export async function importFaireOrders(
  updatedAtMin: string | null,
  oauthAccessTokenOverride: string | null = null,
): Promise<ImportOrdersResponse> {
  if (importInProgress) {
    throw new FaireImportError(
      "FAIRE_IMPORT_IN_PROGRESS",
      "A Faire order import is already running. Wait for it to finish and try again.",
      409,
    );
  }

  importInProgress = true;
  try {
    return await runFaireOrderImport(updatedAtMin, oauthAccessTokenOverride);
  } finally {
    importInProgress = false;
  }
}

async function runFaireProductFetch(
  oauthAccessTokenOverride: string | null,
  authenticationMode: FaireAuthenticationMode,
): Promise<FaireProductsResponse> {
  const configuration = readFaireConfiguration(
    oauthAccessTokenOverride,
    "products",
    authenticationMode,
  );
  const productsById = new Map<string, FaireProductSource>();
  const requestedCursors = new Set<string>();
  let cursor: string | null = null;
  let pageCount = 0;

  for (;;) {
    if (cursor) {
      if (requestedCursors.has(cursor)) {
        throw new FaireImportError(
          "FAIRE_REPEATED_CURSOR",
          "Faire repeated a product pagination cursor, so loading stopped before looping.",
          502,
        );
      }
      requestedCursors.add(cursor);
    }

    const url = new URL(`${configuration.baseUrl}/products`);
    if (cursor) {
      url.searchParams.set("cursor", cursor);
    }

    const response = await fetchFairePage(url, configuration, "products");
    const payload = await readPagePayload(response, "products");
    let page: ReturnType<typeof parseFaireProductsPage>;
    try {
      page = parseFaireProductsPage(payload);
    } catch {
      throw new FaireImportError(
        "FAIRE_INVALID_RESPONSE",
        "Faire returned an unexpected products response. Try again shortly.",
        502,
      );
    }

    pageCount += 1;
    for (const rawProduct of page.products) {
      const product = normalizeFaireProduct(rawProduct);
      if (product) {
        productsById.set(product.productId, product);
      }
    }

    if (!page.nextCursor) {
      break;
    }

    if (requestedCursors.has(page.nextCursor)) {
      throw new FaireImportError(
        "FAIRE_REPEATED_CURSOR",
        "Faire repeated a product pagination cursor, so loading stopped before looping.",
        502,
      );
    }

    if (pageCount >= configuration.maxPages) {
      throw new FaireImportError(
        "FAIRE_PAGE_LIMIT_REACHED",
        `The product feed reached its ${configuration.maxPages}-page safety limit.`,
        502,
      );
    }

    cursor = page.nextCursor;
  }

  return {
    products: Array.from(productsById.values()),
    pageCount,
    loadedAt: new Date().toISOString(),
  };
}

export async function fetchFaireProducts(
  oauthAccessTokenOverride: string | null = null,
): Promise<FaireProductsResponse> {
  return runFaireProductFetch(oauthAccessTokenOverride, "configured");
}

/**
 * Loads products using only the explicitly supplied browser OAuth token.
 * Server-wide API and OAuth environment tokens are intentionally ignored.
 */
export async function fetchFaireProductsWithOAuth(
  oauthAccessToken: string | null,
): Promise<FaireProductsResponse> {
  return runFaireProductFetch(oauthAccessToken, "oauth_cookie");
}

/** Loads products using only the configured brand-portal API token. */
export async function fetchFaireProductsWithApiToken(): Promise<
  FaireProductsResponse
> {
  return runFaireProductFetch(null, "api_token");
}

/**
 * Confirms that the configured credentials can access Faire products without
 * loading or persisting the catalog. This is used to protect metadata-only
 * resources such as production configuration.
 */
export async function verifyFaireAuthorization(
  oauthAccessTokenOverride: string | null = null,
): Promise<void> {
  const configuration = readFaireConfiguration(
    oauthAccessTokenOverride,
    "products",
  );
  const response = await fetchFairePage(
    new URL(`${configuration.baseUrl}/products`),
    configuration,
    "products",
  );
  await response.body?.cancel();
}

/**
 * Verifies only an explicitly supplied browser OAuth token. Environment
 * credentials never satisfy this check.
 */
export async function verifyFaireOAuthAuthorization(
  oauthAccessToken: string | null,
): Promise<void> {
  const configuration = readFaireConfiguration(
    oauthAccessToken,
    "products",
    "oauth_cookie",
  );
  const response = await fetchFairePage(
    new URL(`${configuration.baseUrl}/products`),
    configuration,
    "products",
  );
  await response.body?.cancel();
}

/** Verifies only the configured brand-portal API token. */
export async function verifyFaireApiTokenAuthorization(): Promise<void> {
  const configuration = readFaireConfiguration(null, "products", "api_token");
  const response = await fetchFairePage(
    new URL(`${configuration.baseUrl}/products`),
    configuration,
    "products",
  );
  await response.body?.cancel();
}
