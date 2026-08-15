import { headers } from "next/headers";
import { OrdersDashboard } from "./components/OrdersDashboard";
import { readFaireAccessTokenFromCookieHeader } from "@/lib/faire/oauth";
import type { ManualOrder } from "@/lib/manual-orders/types";
import { verifyFaireOAuthRequestAuthorization } from "@/lib/product-meta/catalog";

export const dynamic = "force-dynamic";

interface HomeProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const oauthErrorMessages: Record<string, string> = {
  access_denied: "Authorization was canceled in Faire. You can try again when ready.",
  invalid_state:
    "The connection request expired or could not be verified. Start a new connection here.",
  missing_code:
    "Faire returned without a usable authorization code. Start the connection again.",
  connection_failed:
    "Faire could not finish the connection. Check the callback URL and try again.",
};

function requestUrlFromHeaders(requestHeaders: Headers): URL {
  const forwardedHost = requestHeaders
    .get("x-forwarded-host")
    ?.split(",")[0]
    ?.trim();
  const host = forwardedHost || requestHeaders.get("host");
  if (!host) return new URL("https://invalid.local/");

  try {
    const forwardedProtocol = requestHeaders
      .get("x-forwarded-proto")
      ?.split(",")[0]
      ?.trim();
    const hostname = new URL(`http://${host}`).hostname.toLowerCase();
    const loopback =
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "[::1]" ||
      hostname === "::1";
    const protocol =
      forwardedProtocol === "http" || forwardedProtocol === "https"
        ? forwardedProtocol
        : loopback
          ? "http"
          : "https";
    return new URL("/", `${protocol}://${host}`);
  } catch {
    return new URL("https://invalid.local/");
  }
}

function isLoopbackUrl(url: URL): boolean {
  const hostname = url.hostname.toLowerCase();
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]" ||
    hostname === "::1"
  );
}

export default async function Home({ searchParams }: HomeProps) {
  const applicationConfigured = Boolean(
    process.env.FAIRE_APPLICATION_ID?.trim() &&
      process.env.FAIRE_APPLICATION_SECRET?.trim(),
  );
  const requestHeaders = await headers();
  const authorizationRequestUrl = requestUrlFromHeaders(requestHeaders);
  const cookieAccessToken = await readFaireAccessTokenFromCookieHeader(
    requestHeaders.get("cookie"),
  );
  const apiAccessToken = process.env.FAIRE_ACCESS_TOKEN?.trim();
  const environmentAccessToken = process.env.FAIRE_OAUTH_ACCESS_TOKEN?.trim();
  const connectionSource = apiAccessToken
    ? "api_token"
    : applicationConfigured
      ? environmentAccessToken
        ? "environment"
        : cookieAccessToken
          ? "oauth"
          : null
      : null;
  const requiredEnvironment = [
    ["FAIRE_APPLICATION_ID", process.env.FAIRE_APPLICATION_ID],
    ["FAIRE_APPLICATION_SECRET", process.env.FAIRE_APPLICATION_SECRET],
  ] as const;
  const missingEnvironment = requiredEnvironment
    .filter(([, value]) => !value?.trim())
    .map(([name]) => name);
  const resolvedSearchParams = await searchParams;
  const rawOauthError = resolvedSearchParams.faire_error;
  const oauthErrorCode = Array.isArray(rawOauthError)
    ? rawOauthError[0]
    : rawOauthError;
  const oauthError = oauthErrorCode
    ? oauthErrorMessages[oauthErrorCode] ??
      "Faire could not finish the connection. Please try again."
    : null;
  let initialManualOrders: ManualOrder[] = [];
  let manualOrdersAuthorized = false;
  const developmentManualOrderFallbackConfigured = Boolean(
    process.env.NODE_ENV === "development" &&
      apiAccessToken &&
      isLoopbackUrl(authorizationRequestUrl),
  );

  if (cookieAccessToken || developmentManualOrderFallbackConfigured) {
    const authorizationHeaders = new Headers();
    const cookieHeader = requestHeaders.get("cookie");
    if (cookieHeader) authorizationHeaders.set("Cookie", cookieHeader);

    try {
      await verifyFaireOAuthRequestAuthorization(
        new Request(authorizationRequestUrl, { headers: authorizationHeaders }),
      );
      manualOrdersAuthorized = true;
    } catch {
      // A credential candidate is not enough to expose persisted manual orders.
      // Faire must confirm it on every server-rendered list load. Production and
      // test accept only a browser OAuth cookie; loopback development may use
      // the server API-token fallback implemented by the catalog helper.
    }
  }

  if (manualOrdersAuthorized) {
    // Keep this import after live Faire authorization so an unauthorized request
    // cannot initialize or query the manual-order database store.
    const { listManualOrders } = await import("@/lib/manual-orders/store");
    initialManualOrders = await listManualOrders();
  }

  return (
    <OrdersDashboard
      applicationConfigured={applicationConfigured}
      connectionConfigured={connectionSource !== null}
      connectionSource={connectionSource}
      initialManualOrders={initialManualOrders}
      manualOrdersAuthorized={manualOrdersAuthorized}
      missingEnvironment={missingEnvironment}
      oauthError={oauthError}
    />
  );
}
