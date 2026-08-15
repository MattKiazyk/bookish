import {
  isAllowedMutationOrigin,
  MAX_PATCH_BODY_BYTES,
  PRODUCT_META_NO_STORE_HEADERS,
  ProductMetadataHttpError,
  productMetadataErrorResponse,
  readJsonRequest,
} from "@/lib/product-meta/http";
import {
  parseProductPropertyConfigPatch,
  ProductMetadataValidationError,
} from "@/lib/product-meta/validation";

export async function GET(): Promise<Response> {
  try {
    const { listProductPropertyConfigs } = await import(
      "@/lib/product-meta/store"
    );
    const configs = await listProductPropertyConfigs();
    return Response.json(
      { configs },
      { status: 200, headers: PRODUCT_META_NO_STORE_HEADERS },
    );
  } catch (error) {
    return productMetadataErrorResponse(error);
  }
}

export async function PATCH(request: Request): Promise<Response> {
  if (!isAllowedMutationOrigin(request)) {
    return Response.json(
      {
        error: "The property configuration update must come from this app.",
        code: "INVALID_PROPERTY_CONFIG_ORIGIN",
      },
      { status: 403, headers: PRODUCT_META_NO_STORE_HEADERS },
    );
  }

  try {
    const body = await readJsonRequest(request, MAX_PATCH_BODY_BYTES);
    const patch = parseProductPropertyConfigPatch(body);
    const { updateProductPropertyConfig } = await import(
      "@/lib/product-meta/store"
    );
    const config = await updateProductPropertyConfig(patch);

    if (!config) {
      return Response.json(
        {
          error: "That property configuration does not exist.",
          code: "PROPERTY_CONFIG_NOT_FOUND",
        },
        { status: 404, headers: PRODUCT_META_NO_STORE_HEADERS },
      );
    }

    return Response.json(
      { config },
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
