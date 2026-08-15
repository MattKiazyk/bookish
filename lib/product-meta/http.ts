export const PRODUCT_META_NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
  Pragma: "no-cache",
};

export const MAX_PATCH_BODY_BYTES = 64 * 1024;
export const MAX_IMPORT_BODY_BYTES = 8 * 1024 * 1024;

export class ProductMetadataHttpError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = "ProductMetadataHttpError";
    this.code = code;
    this.status = status;
  }
}

export function isAllowedMutationOrigin(request: Request): boolean {
  const origin = request.headers.get("Origin");
  if (!origin) {
    return true;
  }

  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

export async function readJsonRequest(
  request: Request,
  maxBytes: number,
): Promise<unknown> {
  const contentLength = request.headers.get("Content-Length");
  if (contentLength) {
    const bytes = Number(contentLength);
    if (Number.isFinite(bytes) && bytes > maxBytes) {
      throw new ProductMetadataHttpError(
        "PRODUCT_METADATA_BODY_TOO_LARGE",
        "The product metadata file is too large.",
        413,
      );
    }
  }

  let body: ArrayBuffer;
  try {
    body = await request.arrayBuffer();
  } catch {
    throw new ProductMetadataHttpError(
      "INVALID_PRODUCT_METADATA_BODY",
      "The product metadata request body could not be read.",
      400,
    );
  }

  if (body.byteLength > maxBytes) {
    throw new ProductMetadataHttpError(
      "PRODUCT_METADATA_BODY_TOO_LARGE",
      "The product metadata file is too large.",
      413,
    );
  }

  const text = new TextDecoder().decode(body);
  if (!text.trim()) {
    throw new ProductMetadataHttpError(
      "INVALID_PRODUCT_METADATA_BODY",
      "The product metadata request body cannot be empty.",
      400,
    );
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ProductMetadataHttpError(
      "INVALID_PRODUCT_METADATA_BODY",
      "The product metadata request body must be valid JSON.",
      400,
    );
  }
}

export function productMetadataErrorResponse(error: unknown): Response {
  if (error instanceof ProductMetadataHttpError) {
    return Response.json(
      { error: error.message, code: error.code },
      { status: error.status, headers: PRODUCT_META_NO_STORE_HEADERS },
    );
  }

  return Response.json(
    {
      error: "Product metadata could not be loaded. Try again.",
      code: "PRODUCT_METADATA_FAILED",
    },
    { status: 500, headers: PRODUCT_META_NO_STORE_HEADERS },
  );
}
