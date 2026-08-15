import {
  FaireImportError,
  importFaireOrders,
} from "@/lib/faire/client";
import {
  readFaireAccessTokenFromCookieHeader,
} from "@/lib/faire/oauth";

const ISO_TIMESTAMP =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
};

function invalidRequest(message: string): FaireImportError {
  return new FaireImportError("INVALID_IMPORT_REQUEST", message, 400);
}

async function readUpdatedAtMin(request: Request): Promise<string | null> {
  let text: string;
  try {
    text = await request.text();
  } catch {
    throw invalidRequest("The import request body could not be read.");
  }

  if (text.trim() === "") {
    return null;
  }

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw invalidRequest("The import request body must be valid JSON.");
  }

  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw invalidRequest("The import request body must be a JSON object.");
  }

  const updatedAtMin = (body as Record<string, unknown>).updatedAtMin;
  if (updatedAtMin === undefined || updatedAtMin === null || updatedAtMin === "") {
    return null;
  }

  if (typeof updatedAtMin !== "string" || !ISO_TIMESTAMP.test(updatedAtMin)) {
    throw invalidRequest("updatedAtMin must be an ISO-8601 timestamp.");
  }

  const timestamp = Date.parse(updatedAtMin);
  if (!Number.isFinite(timestamp)) {
    throw invalidRequest("updatedAtMin must be a valid ISO-8601 timestamp.");
  }

  return new Date(timestamp).toISOString();
}

export async function POST(request: Request): Promise<Response> {
  try {
    const updatedAtMin = await readUpdatedAtMin(request);
    const oauthAccessToken = await readFaireAccessTokenFromCookieHeader(
      request.headers.get("Cookie"),
    );
    const result = await importFaireOrders(updatedAtMin, oauthAccessToken);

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
        error: "The order import could not be completed. Try again.",
        code: "IMPORT_FAILED",
      },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
