import {
  isAllowedMutationOrigin,
  MAX_IMPORT_BODY_BYTES,
  PRODUCT_META_NO_STORE_HEADERS,
  ProductMetadataHttpError,
  productMetadataErrorResponse,
  readJsonRequest,
} from "@/lib/product-meta/http";
import {
  parseProductMetadataExport,
  ProductMetadataValidationError,
} from "@/lib/product-meta/validation";

export async function POST(request: Request): Promise<Response> {
  if (!isAllowedMutationOrigin(request)) {
    return Response.json(
      {
        error: "The product metadata import must come from this app.",
        code: "INVALID_PRODUCT_METADATA_ORIGIN",
      },
      { status: 403, headers: PRODUCT_META_NO_STORE_HEADERS },
    );
  }

  try {
    const body = await readJsonRequest(request, MAX_IMPORT_BODY_BYTES);
    const payload = parseProductMetadataExport(body);
    const {
      importProductColors,
      importProductMetadata,
      importProductPropertyConfigs,
    } = await import("@/lib/product-meta/store");
    await importProductColors(payload.colors);
    const total = await importProductMetadata(payload.products);
    await importProductPropertyConfigs(payload.configs);

    return Response.json(
      {
        imported: payload.products.length,
        configsImported: payload.configs.length,
        colorsImported: payload.colors.length,
        total,
      },
      { status: 200, headers: PRODUCT_META_NO_STORE_HEADERS },
    );
  } catch (error) {
    if (error instanceof ProductMetadataValidationError) {
      return productMetadataErrorResponse(
        new ProductMetadataHttpError(error.code, error.message, 400),
      );
    }
    return productMetadataErrorResponse(error);
  }
}
