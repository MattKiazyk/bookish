import { headers } from "next/headers";
import { OrdersDashboard } from "./components/OrdersDashboard";
import { readFaireAccessTokenFromCookieHeader } from "@/lib/faire/oauth";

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

export default async function Home({ searchParams }: HomeProps) {
  const applicationConfigured = Boolean(
    process.env.FAIRE_APPLICATION_ID?.trim() &&
      process.env.FAIRE_APPLICATION_SECRET?.trim(),
  );
  const requestHeaders = await headers();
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

  return (
    <OrdersDashboard
      applicationConfigured={applicationConfigured}
      connectionConfigured={connectionSource !== null}
      connectionSource={connectionSource}
      missingEnvironment={missingEnvironment}
      oauthError={oauthError}
    />
  );
}
