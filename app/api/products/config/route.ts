import {
  faireCatalogErrorResponse,
  verifyFaireRequestAuthorization,
} from "@/lib/product-meta/catalog";
import {
  isAllowedMutationOrigin,
  MAX_PATCH_BODY_BYTES,
  PRODUCT_META_NO_STORE_HEADERS,
  ProductMetadataHttpError,
  productMetadataErrorResponse,
  readJsonRequest,
} from "@/lib/product-meta/http";
import {
  parseProductColorCreate,
  parseProductPropertyConfigPatch,
  ProductMetadataValidationError,
} from "@/lib/product-meta/validation";

export async function GET(request: Request): Promise<Response> {
  try {
    await verifyFaireRequestAuthorization(request);
    const { listProductColors, listProductPropertyConfigs } = await import(
      "@/lib/product-meta/store"
    );
    const [configs, colors] = await Promise.all([
      listProductPropertyConfigs(),
      listProductColors(),
    ]);
    return Response.json(
      { configs, colors },
      { status: 200, headers: PRODUCT_META_NO_STORE_HEADERS },
    );
  } catch (error) {
    const faireErrorResponse = faireCatalogErrorResponse(error);
    if (faireErrorResponse) return faireErrorResponse;
    return productMetadataErrorResponse(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isAllowedMutationOrigin(request)) {
    return Response.json(
      {
        error: "The color update must come from this app.",
        code: "INVALID_PRODUCT_COLOR_ORIGIN",
      },
      { status: 403, headers: PRODUCT_META_NO_STORE_HEADERS },
    );
  }

  try {
    await verifyFaireRequestAuthorization(request);
    const body = await readJsonRequest(request, MAX_PATCH_BODY_BYTES);
    const input = parseProductColorCreate(body);
    const { addProductColor } = await import("@/lib/product-meta/store");
    const color = await addProductColor(input.name);
    return Response.json(
      { color },
      { status: 201, headers: PRODUCT_META_NO_STORE_HEADERS },
    );
  } catch (error) {
    const faireErrorResponse = faireCatalogErrorResponse(error);
    if (faireErrorResponse) return faireErrorResponse;
    if (error instanceof ProductMetadataValidationError) {
      return productMetadataErrorResponse(
        new ProductMetadataHttpError(error.code, error.message, 400),
      );
    }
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
    await verifyFaireRequestAuthorization(request);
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
    const faireErrorResponse = faireCatalogErrorResponse(error);
    if (faireErrorResponse) return faireErrorResponse;
    if (error instanceof ProductMetadataValidationError) {
      return productMetadataErrorResponse(
        new ProductMetadataHttpError(error.code, error.message, 400),
      );
    }
    return productMetadataErrorResponse(error);
  }
}
