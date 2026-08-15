import {
  isAllowedMutationOrigin,
  MAX_PATCH_BODY_BYTES,
  PRODUCT_META_NO_STORE_HEADERS,
  ProductMetadataHttpError,
  productMetadataErrorResponse,
  readJsonRequest,
} from "@/lib/product-meta/http";
import {
  parseProductMetadataPatch,
  ProductMetadataValidationError,
} from "@/lib/product-meta/validation";

export async function GET(): Promise<Response> {
  try {
    const { listProductColors, listProductMetadata } = await import(
      "@/lib/product-meta/store"
    );
    const [products, colors] = await Promise.all([
      listProductMetadata(),
      listProductColors(),
    ]);
    return Response.json(
      { products, colors },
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
        error: "The product update must come from this app.",
        code: "INVALID_PRODUCT_METADATA_ORIGIN",
      },
      { status: 403, headers: PRODUCT_META_NO_STORE_HEADERS },
    );
  }

  try {
    const body = await readJsonRequest(request, MAX_PATCH_BODY_BYTES);
    const patch = parseProductMetadataPatch(body);
    const { updateProductMetadata } = await import("@/lib/product-meta/store");
    const product = await updateProductMetadata(patch);

    if (!product) {
      return Response.json(
        {
          error: "That product is not in the metadata database.",
          code: "PRODUCT_METADATA_NOT_FOUND",
        },
        { status: 404, headers: PRODUCT_META_NO_STORE_HEADERS },
      );
    }

    return Response.json(
      { product },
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
